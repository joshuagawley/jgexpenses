import type { Html } from "@effect/ui/html";

const svgBase = <M>(h: Html.H<M>, size: number, className = "") =>
  h.svg
    .attrs({
      width: String(size),
      height: String(size),
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .class("block shrink-0", className);

export const ListIcon = <M>(h: Html.H<M>, size = 16, className = "") =>
  svgBase(h, size, className).children(
    h.line.attrs({ x1: "8", y1: "6", x2: "21", y2: "6" }),
    h.line.attrs({ x1: "8", y1: "12", x2: "21", y2: "12" }),
    h.line.attrs({ x1: "8", y1: "18", x2: "21", y2: "18" }),
    h.line.attrs({ x1: "3", y1: "6", x2: "3.01", y2: "6" }),
    h.line.attrs({ x1: "3", y1: "12", x2: "3.01", y2: "12" }),
    h.line.attrs({ x1: "3", y1: "18", x2: "3.01", y2: "18" }),
  );

export const InboxTrayIcon = <M>(h: Html.H<M>, size = 16, className = "") =>
  svgBase(h, size, className).children(
    h.polyline.attrs({ points: "22 12 16 12 14 15 10 15 8 12 2 12" }),
    h.path.attrs({
      d: "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",
    }),
  );

export const GroupsIcon = <M>(h: Html.H<M>, size = 18, className = "") =>
  svgBase(h, size, className).children(
    h.path.attrs({ d: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" }),
    h.circle.attrs({ cx: "9", cy: "7", r: "4" }),
    h.path.attrs({ d: "M23 21v-2a4 4 0 0 0-3-3.87" }),
    h.path.attrs({ d: "M16 3.13a4 4 0 0 1 0 7.75" }),
  );

export const SettingsIcon = <M>(h: Html.H<M>, size = 16, className = "") =>
  svgBase(h, size, className).children(
    h.circle.attrs({ cx: "12", cy: "12", r: "3" }),
    h.path.attrs({
      d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
    }),
  );

export const ChevronLeftIcon = <M>(h: Html.H<M>, size = 16, className = "") =>
  svgBase(h, size, className).children(h.polyline.attrs({ points: "15 18 9 12 15 6" }));

export const ChevronRightIcon = <M>(h: Html.H<M>, size = 16, className = "") =>
  svgBase(h, size, className).children(h.polyline.attrs({ points: "9 18 15 12 9 6" }));

export const PlusIcon = <M>(h: Html.H<M>, size = 20, className = "") =>
  svgBase(h, size, className).children(
    h.line.attrs({ x1: "12", y1: "5", x2: "12", y2: "19" }),
    h.line.attrs({ x1: "5", y1: "12", x2: "19", y2: "12" }),
  );
