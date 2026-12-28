/*! erafield (map startup during style changes) - AGPL-3.0-or-later (see LICENSE). */
const detachedMapContainer = new Error("Map container detached before initialization");

export function guardMapStartup(mapLib) {
  return {
    ...mapLib,
    Map: new Proxy(mapLib.Map, {
      construct(MapConstructor, args, newTarget) {
        const container = args[0]?.container;
        // The wrapper's async initialization can run after React clears its ref
        // and before passive cleanup. World creates a fresh map on every remount.
        if (container == null || container.isConnected === false) {
          throw detachedMapContainer;
        }
        return Reflect.construct(MapConstructor, args, newTarget);
      },
    }),
  };
}

export function mapStartupErrorHandler(onError) {
  return (event) => {
    if (event.error === detachedMapContainer) return;
    if (onError) onError(event);
    else console.error(event.error);
  };
}
