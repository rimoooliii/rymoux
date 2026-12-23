export type Typography = "book" | "interface";
export type Appearance = "system" | "light" | "dark";
export type Density = "comfortable" | "compact";

export function readPreference(name: string) {
  return typeof localStorage === "undefined" ? null : localStorage.getItem("rymoux." + name);
}

export function writePreference(name: string, value: string) {
  localStorage.setItem("rymoux." + name, value);
  document.documentElement.dataset[name] = value;
}

export function applyPreferences() {
  for (const name of ["typography", "appearance", "textSize", "density", "language"]) {
    const value = readPreference(name);
    if (value) document.documentElement.dataset[name] = value;
  }
}
