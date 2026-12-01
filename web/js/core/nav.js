export const VIEW_ORDER = [
  "deck",
  "aim",
  "coach",
  "film",
  "lab",
  "drills",
  "progress",
  "library",
  "settings",
];

export function parseRoute() {
  const raw = (location.hash || "").replace(/^#\/?/, "");
  const [viewRaw, paramRaw] = raw.split("/");
  const view = VIEW_ORDER.includes(viewRaw) ? viewRaw : "deck";
  let param = "";
  if (paramRaw) {
    try {
      param = decodeURIComponent(paramRaw);
    } catch (error) {
      param = paramRaw;
    }
  }
  return { view, param };
}

export function navigate(view, param = "") {
  const target = `#/${view}${param ? `/${encodeURIComponent(param)}` : ""}`;
  if (location.hash === target) {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    return;
  }
  location.hash = target;
}

export function replaceQueryParam(name, value) {
  const url = new URL(location.href);
  if (value) url.searchParams.set(name, value);
  else url.searchParams.delete(name);
  history.replaceState(null, "", url);
}

export function readQueryParam(name) {
  return new URL(location.href).searchParams.get(name) || "";
}
