// @ts-check
/** Przekazuje zdarzenie tylko wtedy, gdy moduł diagnostyki jest dostępny.
 * @param {string} action
 * @param {unknown} [payload]
 * @param {string} [level]
 */
export function logAction(action, payload, level) {
    const logger = Reflect.get(globalThis, 'logAction');
    if (typeof logger === 'function') logger(action, payload, level);
}
