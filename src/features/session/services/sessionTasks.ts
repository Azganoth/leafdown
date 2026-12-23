import { RestartableTaskRunner, SequentialTaskQueue } from "@/lib/async";
import { CancellationTokenSource, type CancellationToken } from "@/lib/cancellation";

export const saveTaskQueue = new SequentialTaskQueue();
export const runAfterPendingSaves = <T>(task: () => Promise<T>) => saveTaskQueue.run(task);
export const openTransitionRunner = new RestartableTaskRunner();
const backgroundOpens = new SequentialTaskQueue();
let backgroundSession = new CancellationTokenSource();

export const runBackgroundOpen = (open: (token: CancellationToken) => Promise<boolean>) => {
  const { token } = backgroundSession;
  return backgroundOpens.run(() => (token.isCancellationRequested ? false : open(token)));
};

export const cancelOpenSessionTransitions = () => {
  openTransitionRunner.cancel();
  backgroundSession.dispose();
  backgroundSession = new CancellationTokenSource();
};
