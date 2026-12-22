use std::{env, fs, path::Path, process};

use drawing_pair_probe::{Pair, Store, save_inline};

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().collect();
    if args.len() < 4 {
        return Err("usage: drawing-pair-probe <save|open|recover|snapshot|restore> <document-dir> <state-dir> [pair.json] [stop-after-stage]".into());
    }
    let store = Store::new(Path::new(&args[2]), Path::new(&args[3]))?;
    match args[1].as_str() {
        "save-inline" => {
            let pair: Pair = serde_json::from_str(&fs::read_to_string(
                args.get(4).ok_or("pair.json required")?,
            )?)?;
            let path = Path::new(&args[2]).join("inline.md");
            let before = match fs::read_to_string(&path) {
                Ok(value) => Some(value),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                Err(error) => return Err(error.into()),
            };
            let text = format!(
                "{}\n```leafdown-surface\n{}\n```\n",
                pair.markdown.ok_or("missing Markdown")?,
                pair.drawing.ok_or("missing drawing")?
            );
            save_inline(&path, &before, &text, |stage| {
                if args.get(5).is_some_and(|requested| requested == stage) {
                    process::exit(73);
                }
            })?;
        }
        "save" | "snapshot" => {
            let pair: Pair = serde_json::from_str(&fs::read_to_string(
                args.get(4).ok_or("pair.json required")?,
            )?)?;
            if args[1] == "snapshot" {
                store.snapshot(&pair)?;
            } else {
                let expected = store.read()?;
                store.save(&expected, &pair, |stage| {
                    if args.get(5).is_some_and(|requested| requested == stage) {
                        process::exit(73);
                    }
                })?;
            }
        }
        "recover" => {
            println!("{}", store.recover()?);
        }
        "open" => println!("{}", serde_json::to_string(&store.read()?)?),
        "restore" => println!("{}", serde_json::to_string(&store.restore_snapshot()?)?),
        _ => return Err("unknown operation".into()),
    }
    Ok(())
}
fn main() {
    if let Err(error) = run() {
        eprintln!("{error}");
        process::exit(1);
    }
}
