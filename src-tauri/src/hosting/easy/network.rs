use std::{
    net::{Ipv4Addr, TcpListener, ToSocketAddrs},
    ptr, slice,
};

use serde::{Deserialize, Serialize};
use uuid::Uuid;
use windows_sys::Win32::{
    NetworkManagement::{
        IpHelper::{FreeMibTable, GetIfEntry2, GetUnicastIpAddressTable, MIB_IF_ROW2},
        Ndis::IfOperStatusUp,
    },
    Networking::WinSock::{AF_INET, IpDadStatePreferred},
};

use super::Error;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Endpoint {
    pub(super) adapter: Uuid,
    pub(super) address: Ipv4Addr,
    pub(super) port: u16,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Adapter {
    id: Uuid,
    name: String,
    address: Ipv4Addr,
    suggested_port: Option<u16>,
}

pub(super) fn adapters(suggest: bool) -> Result<Vec<Adapter>, Error> {
    let mut table = ptr::null_mut();
    if unsafe { GetUnicastIpAddressTable(AF_INET, &mut table) } != 0 || table.is_null() {
        return Err(Error::Disconnected);
    }
    let mut result = Vec::new();
    // Windows owns the variable-length Table array until FreeMibTable.
    let rows =
        unsafe { slice::from_raw_parts((*table).Table.as_ptr(), (*table).NumEntries as usize) };
    for row in rows {
        let address =
            Ipv4Addr::from(unsafe { row.Address.Ipv4.sin_addr.S_un.S_addr }.to_ne_bytes());
        if !address.is_private() || row.DadState != IpDadStatePreferred || row.SkipAsSource != 0 {
            continue;
        }
        let mut interface = MIB_IF_ROW2 {
            InterfaceLuid: row.InterfaceLuid,
            ..Default::default()
        };
        if unsafe { GetIfEntry2(&mut interface) } != 0 || interface.OperStatus != IfOperStatusUp {
            continue;
        }
        let guid = interface.InterfaceGuid;
        let name = &interface.Alias;
        let end = name.iter().position(|c| *c == 0).unwrap_or(name.len());
        result.push(Adapter {
            id: Uuid::from_fields(guid.data1, guid.data2, guid.data3, &guid.data4),
            name: String::from_utf16_lossy(&name[..end]),
            address,
            suggested_port: if suggest {
                TcpListener::bind((address, 0))
                    .and_then(|s| s.local_addr())
                    .ok()
                    .map(|a| a.port())
            } else {
                None
            },
        });
    }
    unsafe { FreeMibTable(table.cast()) };
    Ok(result)
}

impl Endpoint {
    pub(super) fn check(self) -> Result<(), Error> {
        self.check_in(&adapters(false)?)
    }

    pub(super) fn check_in(self, adapters: &[Adapter]) -> Result<(), Error> {
        if self.port == 0 || self.adapter.is_nil() || !self.address.is_private() {
            return Err(Error::InvalidAddress);
        }
        let mut matching = adapters.iter().filter(|a| a.id == self.adapter).peekable();
        if matching.peek().is_none() {
            return Err(Error::Disconnected);
        }
        if !matching.any(|a| a.address == self.address) {
            return Err(Error::AddressChanged);
        }
        if adapters
            .iter()
            .any(|a| a.address == self.address && a.id != self.adapter)
        {
            return Err(Error::InvalidAddress);
        }
        Ok(())
    }

    pub(super) fn resolve(self, hostname: &str) -> Result<(), Error> {
        let answers = (format!("{hostname}."), self.port)
            .to_socket_addrs()
            .map_err(|_| Error::Dns)?;
        self.check_answers(answers.map(|a| a.ip()))
    }

    pub(super) fn check_answers(
        self,
        answers: impl Iterator<Item = std::net::IpAddr>,
    ) -> Result<(), Error> {
        let mut found = false;
        for answer in answers {
            if answer != self.address {
                return Err(Error::Dns);
            }
            found = true;
        }
        found.then_some(()).ok_or(Error::Dns)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn address_belongs_to_the_selected_live_adapter_only() {
        let selected = Endpoint {
            adapter: Uuid::new_v4(),
            address: Ipv4Addr::new(192, 168, 1, 9),
            port: 443,
        };
        let mut nic = Adapter {
            id: selected.adapter,
            address: selected.address,
            name: String::new(),
            suggested_port: None,
        };
        assert_eq!(selected.check_in(&[]), Err(Error::Disconnected));
        assert_eq!(selected.check_in(std::slice::from_ref(&nic)), Ok(()));
        nic.address = Ipv4Addr::new(10, 0, 0, 1);
        assert_eq!(
            selected.check_in(std::slice::from_ref(&nic)),
            Err(Error::AddressChanged)
        );
        nic.id = Uuid::new_v4();
        nic.address = selected.address;
        assert_eq!(selected.check_in(&[nic]), Err(Error::Disconnected));
        assert_eq!(selected.check_answers(std::iter::empty()), Err(Error::Dns));
        assert_eq!(
            selected
                .check_answers([selected.address.into(), Ipv4Addr::LOCALHOST.into()].into_iter()),
            Err(Error::Dns)
        );
        assert_eq!(
            selected.check_answers([selected.address.into()].into_iter()),
            Ok(())
        );
        for adapter in adapters(true).unwrap() {
            assert!(adapter.address.is_private());
            assert!(!adapter.id.is_nil());
        }
    }
}
