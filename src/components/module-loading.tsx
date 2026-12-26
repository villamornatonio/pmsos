export function ModuleLoading() {
  return (
    <div className="module-loading" aria-live="polite" aria-busy="true">
      <span className="module-loading-spinner" aria-hidden="true" />
      <span>Loading records...</span>
      <div className="module-loading-lines">
        <i />
        <i />
        <i />
      </div>
    </div>
  );
}
