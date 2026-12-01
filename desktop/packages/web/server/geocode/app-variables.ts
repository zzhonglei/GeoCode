// Prefixes rather than names, so the variables upstream adds later are dropped too.
const APP_VARIABLE_PREFIXES = Object.freeze(['OPENCODE_', 'OPENCHAMBER_', 'OTEL_', 'BUN_', 'ELECTRON_']);

// Windows reads names in any case, so `Opencode_Binary` is `OPENCODE_BINARY` there.
const comparable = (key: string) => (process.platform === 'win32' ? key.toUpperCase() : key);

export const isAppVariable = (key: string) => APP_VARIABLE_PREFIXES.some((prefix) => comparable(key).startsWith(prefix));

export const withoutAppVariables = <Value>(environment: Record<string, Value>): Record<string, Value> =>
  Object.fromEntries(Object.entries(environment).filter(([key]) => !isAppVariable(key)));

// Set in Settings they would move the kernel's and GeoEngine's files, while the shell kept its own where they were.
const SETTINGS_DIRECTORY_VARIABLES = Object.freeze(['HOME', 'USERPROFILE', 'TMPDIR', 'TMP', 'TEMP']);

export const withoutDirectoryVariables = <Value>(environment: Record<string, Value>): Record<string, Value> =>
  Object.fromEntries(Object.entries(environment).filter(([key]) => !SETTINGS_DIRECTORY_VARIABLES.includes(comparable(key))));

// The shell's own directories (`useGeoCodeDataDir`): an OpenChamber the user runs in a terminal would take them for its own.
export const dropShellDirectories = (environment: Record<string, string | undefined>) => {
  delete environment.OPENCHAMBER_DATA_DIR;
  delete environment.OPENCHAMBER_MANAGED_PROCESS_REGISTRY;
};
