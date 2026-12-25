import { useEffect, useLayoutEffect, useRef } from "react";

import { handleUnexpectedError } from "./errors";
import { DisposableStore } from "./lifecycle";

export const usePlatformEvent = <TPayload>(
  subscribe: (listener: (payload: TPayload) => void) => Promise<() => void>,
  handler: (payload: TPayload) => void | Promise<void>,
  operation: string,
) => {
  const handlerRef = useRef(handler);

  useLayoutEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  useEffect(() => {
    const disposables = new DisposableStore();

    void subscribe((event) => {
      void Promise.resolve(handlerRef.current(event)).catch((error) =>
        handleUnexpectedError(error, operation),
      );
    })
      .then((unlisten) => {
        disposables.add(unlisten);
      })
      .catch((error) => handleUnexpectedError(error, operation));

    return () => {
      disposables.dispose();
    };
  }, [subscribe, operation]);
};
