/*
 * Copyright 2026 Adobe. All rights reserved.
 * This file is licensed to you under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License. You may obtain a copy
 * of the License at http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under
 * the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
 * OF ANY KIND, either express or implied. See the License for the specific language
 * governing permissions and limitations under the License.
 */

/**
 * Runs a save task one at a time, so an older save never overwrites a newer one.
 *
 * A request queues one run after the current run. All requests made before that
 * run starts share it. The promises of the queue never reject, so a run that
 * throws does not stop the runs after it.
 *
 * @param {() => Promise<void>} task Saves the latest state when it runs.
 * @returns {{ request: () => Promise<void>, whenIdle: () => Promise<void> }}
 */
export function createSaveQueue(task) {
  let tail = Promise.resolve();
  let queued = false;

  function runQueued() {
    queued = false;
    return task();
  }

  // Queues a run, or shares the run that waits in the queue.
  function request() {
    if (!queued) {
      queued = true;
      tail = tail.then(runQueued).catch((error) => {
        // eslint-disable-next-line no-console
        console.error('[form] A save run failed unexpectedly', error);
      });
    }
    return tail;
  }

  return {
    request,
    // Resolves after every run requested so far.
    whenIdle: () => tail,
  };
}
