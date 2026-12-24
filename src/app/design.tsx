"use client";
/* Design systém aplikace: barvy, typografie a společné komponenty (postranní menu, horní panel, hledání, tabulka,
 * kontextová nabídka, potvrzovací okno, kontrola formulářů). Styly mají vyšší váhu než globals.css, takže staré
 * vzhledy sdílených tříd vypínají a všechny stránky vypadají stejně.
 * Barvy se mění na jednom místě: proměnné --blue, --yel, --red… na začátku DS_CSS. */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

export const DS_CSS = `/* ---- základ a proměnné ---- */
.ds { --blue: #0050aa; --blue-d: #003e85; --blue-l: #e8f0f9; --yel: #ffd800; --red: #c8102e; --red-l: #fdecef; --ok: #1c7a46; --ok-l: #e6f4ec; --warn: #8a5a00; --warn-l: #fff6d6; --ink: #17202b; --ink2: #3d4957; --mut: #626f7e; --line: #dfe4ea; --line2: #edf0f3; --bg: #f2f4f6; --card: #fff; --side: #1d232b; --r: 10px; --rs: 7px; --sh: 0 1px 2px rgba(23,32,43,.05); --sh2: 0 12px 32px rgba(23,32,43,.16); }
.ds.ds.app-shell { all: revert; display: grid; grid-template-columns: 236px minmax(0, 1fr); min-height: 100vh; background: var(--bg); color: var(--ink); font-family: "IBM Plex Sans", "Segoe UI", system-ui, -apple-system, Roboto, sans-serif; font-size: 14px; line-height: 1.45; -webkit-font-smoothing: antialiased; }
.ds.ds.app-shell.is-mini { grid-template-columns: 64px minmax(0, 1fr); }
.ds.ds.app-shell > * { min-width: 0; }
.ds.ds *, .ds.ds *::before, .ds.ds *::after { box-sizing: border-box; }
body:has(> .ds), body:has(.ds.app-shell) { margin: 0; background: #f2f4f6; }
:where(.ds) button { font: inherit; text-transform: none; letter-spacing: 0; }
:where(.ds) :is(h1,h2,h3,h4) { font-weight: 600; } :where(.ds) :is(h1,h2,h3,h4) { color: var(--ink); line-height: 1.25; letter-spacing: 0; }
:where(.ds) a { color: var(--blue); }
:where(.ds) input:where(:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=color])), :where(.ds) select, :where(.ds) textarea, .ds.ds :is(.toolbar, .employee-form, .add-row, .coverage-item, .panel-heading, .dt-b, .crew-block) :is(input:where(:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=color])), select, textarea) { font: inherit; font-size: 13.5px; color: var(--ink); background: #fff; border: 1px solid #c9d1da; border-radius: var(--rs); padding: 7px 10px; min-height: 36px; max-width: 100%; }
.ds.ds :is(.toolbar, .dt-b) > :is(input, select) { height: auto; }
:where(.ds) :is(input, select, textarea):hover:not(:disabled) { border-color: #9aa7b5; }
:where(.ds) :is(input, select, textarea):focus { outline: none; border-color: var(--blue); box-shadow: 0 0 0 3px rgba(0,80,170,.16); }
:where(.ds) [aria-invalid=true] { border-color: var(--red) !important; box-shadow: 0 0 0 3px rgba(200,16,46,.12) !important; }
:where(.ds) input:where([type=checkbox], [type=radio]) { accent-color: var(--blue); width: 16px; height: 16px; }
:where(.ds) :is(button, a, [role=button], [role=tab]):focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
.ds-err { display: block; color: #c8102e; font-size: 12px; font-weight: 500; margin-top: 4px; }

/* ---- vypnutí starých stylů: tyhle třídy od teď řídí jen design systém ---- */
.ds.ds :is(.panel, .subpage-panel, .panel-heading, .section-heading, .coverage, .coverage-item, .start-button, .skip-button, .dismiss-button, .speed-button, .text-button, .icon-button, .add-row, .employee-table, .table-header, .employee-row, .employee-name, .employee-avatar, .employee-pay, .employee-role, .employee-status, .employee-form, .empty-employees, .assign-select, .status-select, .muted-text, .task-count, .performance, .performance-track, .toolbar, .time-controls, .stats-grid, .stat-card, .stat-top, .stat-icon, .stat-value, .stat-foot, .finance-line, .finance-button, .finance-symbol, .crew-block, .notice-bar, .notice-symbol, .farewell-backdrop, .farewell-modal, .farewell-head, .farewell-list, .farewell-msg, .farewell-foot, .page-content, .page-description, .main-grid, .staff-panel, .right-column, .tasks-panel, .task-item, .task-dot, .task-arrow, .bottom-grid, .bottom-panel, .event-row, .event-icon, .footer, .subpage, .seg-tabs, .seg-tab, .placeholder-panel, .placeholder-icon, .status-pill, .live-tag, .sch-table, .mg-tile, .mg-tile-top, .mg-tiles, .transfer-card) { all: revert; box-sizing: border-box; }
.ds.ds :is(.panel, .subpage-panel, .panel-heading, .section-heading, .coverage, .coverage-item, .start-button, .skip-button, .dismiss-button, .speed-button, .text-button, .icon-button, .add-row, .employee-table, .table-header, .employee-row, .employee-name, .employee-avatar, .employee-pay, .employee-role, .employee-status, .employee-form, .empty-employees, .assign-select, .status-select, .muted-text, .task-count, .performance, .performance-track, .toolbar, .time-controls, .stats-grid, .stat-card, .stat-top, .stat-icon, .stat-value, .stat-foot, .finance-line, .finance-button, .finance-symbol, .crew-block, .notice-bar, .notice-symbol, .farewell-backdrop, .farewell-modal, .farewell-head, .farewell-list, .farewell-msg, .farewell-foot, .page-content, .page-description, .main-grid, .staff-panel, .right-column, .tasks-panel, .task-item, .task-dot, .task-arrow, .bottom-grid, .bottom-panel, .event-row, .event-icon, .footer, .subpage, .seg-tabs, .seg-tab, .placeholder-panel, .placeholder-icon, .status-pill, .live-tag, .sch-table, .mg-tile, .mg-tile-top, .mg-tiles, .transfer-card)::before, .ds.ds :is(.panel, .subpage-panel, .panel-heading, .section-heading, .coverage, .coverage-item, .start-button, .skip-button, .dismiss-button, .speed-button, .text-button, .icon-button, .add-row, .employee-table, .table-header, .employee-row, .employee-name, .employee-avatar, .employee-pay, .employee-role, .employee-status, .employee-form, .empty-employees, .assign-select, .status-select, .muted-text, .task-count, .performance, .performance-track, .toolbar, .time-controls, .stats-grid, .stat-card, .stat-top, .stat-icon, .stat-value, .stat-foot, .finance-line, .finance-button, .finance-symbol, .crew-block, .notice-bar, .notice-symbol, .farewell-backdrop, .farewell-modal, .farewell-head, .farewell-list, .farewell-msg, .farewell-foot, .page-content, .page-description, .main-grid, .staff-panel, .right-column, .tasks-panel, .task-item, .task-dot, .task-arrow, .bottom-grid, .bottom-panel, .event-row, .event-icon, .footer, .subpage, .seg-tabs, .seg-tab, .placeholder-panel, .placeholder-icon, .status-pill, .live-tag, .sch-table, .mg-tile, .mg-tile-top, .mg-tiles, .transfer-card)::after { content: none; }
.ds.ds :is(.panel, .stat-card, .coverage-item, .employee-row, .employee-name, .employee-pay, .add-row, .finance-line, .task-item, .event-row, .section-heading, .panel-heading) > :where(span, small, strong, p, h2, h3) { margin: 0; }
.ds.ds :is(.start-button, .skip-button, .dismiss-button, .speed-button, .text-button, .icon-button, .finance-button, .seg-tab, .task-item) { font-family: inherit; line-height: 1.3; }

/* ---- postranní navigace ---- */
.ds.ds .ds-side { grid-column: 1; grid-row: 1 / span 99; position: sticky; top: 0; height: 100vh; background: var(--side); color: #c5ccd5; display: flex; flex-direction: column; z-index: 60; overflow: hidden; }
.ds.ds .ds-brand { display: flex; align-items: center; gap: 10px; padding: 14px 14px 12px; height: 60px; border-bottom: 1px solid #2c343f; flex-shrink: 0; }
.ds.ds .ds-mark { width: 34px; height: 34px; flex-shrink: 0; border-radius: 8px; background: var(--blue); color: #fff; display: grid; place-items: center; }
.ds.ds .ds-brand b { display: block; color: #fff; font-size: 14.5px; font-weight: 600; line-height: 1.2; white-space: nowrap; } .ds.ds .ds-brand small { color: #8f9aa8; font-size: 11.5px; white-space: nowrap; }
.ds.ds .ds-nav { flex: 1; overflow-y: auto; overflow-x: hidden; padding: 10px 10px 14px; scrollbar-width: thin; scrollbar-color: #3a4450 transparent; }
.ds.ds .ds-cap { font-size: 11px; font-weight: 500; color: #7f8b99; padding: 14px 10px 5px; white-space: nowrap; } .ds.ds .ds-cap:first-child { padding-top: 4px; }
.ds.ds .ds-item { display: flex; align-items: center; gap: 11px; width: 100%; height: 36px; padding: 0 10px; margin: 1px 0; border: 0; border-radius: 7px; background: none; color: #c5ccd5; font-size: 13.5px; text-align: left; text-decoration: none; cursor: pointer; position: relative; white-space: nowrap; transition: background .12s, color .12s; }
.ds.ds .ds-item:hover { background: #28303a; color: #fff; }
.ds.ds .ds-item.on { background: #2d3743; color: #fff; font-weight: 600; } .ds.ds .ds-item.on::before { content: ""; position: absolute; left: -10px; top: 7px; bottom: 7px; width: 3px; border-radius: 0 3px 3px 0; background: var(--yel); }
.ds.ds .ds-item svg { flex-shrink: 0; } .ds.ds .ds-item.on svg { color: var(--yel); }
.ds.ds .ds-item > span { flex: 1; overflow: hidden; text-overflow: ellipsis; }
.ds.ds .ds-n { font-style: normal; font-size: 11px; font-weight: 600; min-width: 20px; height: 18px; line-height: 18px; text-align: center; padding: 0 5px; border-radius: 9px; background: #3b4653; color: #fff; } .ds.ds .ds-n.hot { background: var(--red); }
.ds.ds .ds-foot { border-top: 1px solid #2c343f; padding: 8px 10px; flex-shrink: 0; }
.ds.ds .is-mini .ds-brand > div:last-child, .ds.ds .is-mini .ds-cap, .ds.ds .is-mini .ds-item > span { display: none; } .ds.ds .is-mini .ds-brand { padding: 13px 15px; } .ds.ds .is-mini .ds-item { justify-content: center; padding: 0; } .ds.ds .is-mini .ds-n { position: absolute; top: 2px; right: 1px; min-width: 16px; height: 15px; line-height: 15px; font-size: 9.5px; padding: 0 3px; }
.ds.ds .is-mini .ds-nav > div + div { border-top: 1px solid #2c343f; margin-top: 7px; padding-top: 7px; }
.ds.ds.app-shell.is-mini .ds-brand > div:last-child, .ds.ds.app-shell.is-mini .ds-cap, .ds.ds.app-shell.is-mini .ds-item > span { display: none; } .ds.ds.app-shell.is-mini .ds-item { justify-content: center; padding: 0; } .ds.ds.app-shell.is-mini .ds-brand { padding: 13px 15px; } .ds.ds.app-shell.is-mini .ds-n { position: absolute; top: 2px; right: 0; min-width: 16px; height: 15px; line-height: 15px; font-size: 9.5px; padding: 0 3px; } .ds.ds.app-shell.is-mini .ds-nav > div + div { border-top: 1px solid #2c343f; margin-top: 7px; padding-top: 7px; }
.ds.ds .ds-scrim { display: none; }

/* ---- horní panel ---- */
.ds.ds .ds-work { grid-column: 2; display: flex; flex-direction: column; min-width: 0; }
.ds.ds .ds-top { position: sticky; top: 0; z-index: 50; height: 60px; background: #fff; border-bottom: 1px solid var(--line); display: flex; align-items: center; gap: 10px; padding: 0 22px 0 14px; }
.ds.ds .ds-top h1 { font-size: 16.5px; font-weight: 600; margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .ds.ds .ds-top .ttl { min-width: 0; flex: 0 1 auto; } .ds.ds .ds-top .ttl small { color: var(--mut); font-size: 12px; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ds.ds .ds-ib { width: 36px; height: 36px; border: 0; border-radius: 8px; background: none; color: var(--ink2); display: grid; place-items: center; cursor: pointer; position: relative; flex-shrink: 0; } .ds.ds .ds-ib:hover { background: var(--bg); }
.ds.ds .ds-ib .dot { position: absolute; top: 2px; right: 1px; background: var(--red); color: #fff; font-size: 10px; font-weight: 600; min-width: 16px; height: 16px; line-height: 16px; border-radius: 8px; padding: 0 4px; }
.ds.ds .ds-find { flex: 1 1 300px; max-width: 440px; margin: 0 auto; height: 36px; display: flex; align-items: center; gap: 9px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--mut); padding: 0 10px; font-size: 13.5px; cursor: pointer; text-align: left; min-width: 0; } .ds.ds .ds-find:hover { border-color: #b5bfca; background: #fff; } .ds.ds .ds-find span { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; } .ds.ds .ds-find kbd { font: inherit; font-size: 11px; border: 1px solid var(--line); background: #fff; border-radius: 5px; padding: 1px 6px; white-space: nowrap; }
.ds.ds .ds-store { display: flex; align-items: center; gap: 9px; height: 40px; border: 1px solid var(--line); border-radius: 8px; background: #fff; padding: 0 11px; cursor: pointer; text-align: left; color: var(--ink2); white-space: nowrap; } .ds.ds .ds-store:hover { background: var(--bg); } .ds.ds .ds-store b { display: block; font-size: 12.5px; font-weight: 600; color: var(--ink); line-height: 1.25; } .ds.ds .ds-store small { display: block; font-size: 11.5px; color: var(--mut); line-height: 1.25; } .ds.ds .ds-store i { width: 7px; height: 7px; border-radius: 50%; background: #29a35a; } .ds.ds .ds-store i.off { background: #9aa7b5; }
.ds.ds .ds-date { white-space: nowrap; text-align: right; font-size: 11.5px; color: var(--mut); line-height: 1.3; } .ds.ds .ds-date b { display: block; color: var(--ink); font-size: 13.5px; font-weight: 600; font-variant-numeric: tabular-nums; }
.ds.ds .ds-me { display: flex; align-items: center; border: 0; background: none; padding: 2px; border-radius: 50%; cursor: pointer; }
.ds.ds .ds-av { width: 34px; height: 34px; border-radius: 50%; background: var(--blue); color: #fff; font-size: 12.5px; font-weight: 600; display: grid; place-items: center; overflow: hidden; flex-shrink: 0; } .ds.ds .ds-av img { width: 100%; height: 100%; object-fit: cover; }
.ds.ds .ds-pop { position: absolute; right: 0; top: 46px; width: 360px; max-width: calc(100vw - 24px); background: #fff; border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--sh2); overflow: hidden; z-index: 70; animation: ds-in .13s ease-out; } .ds.ds .ds-pop > header { display: flex; justify-content: space-between; align-items: center; padding: 12px 15px; border-bottom: 1px solid var(--line2); } .ds.ds .ds-pop > header b { font-weight: 600; } .ds.ds .ds-pop > div { max-height: 60vh; overflow: auto; padding: 5px; }
.ds.ds .ds-pi { display: flex; gap: 11px; align-items: flex-start; width: 100%; border: 0; background: none; border-radius: 8px; padding: 9px 10px; text-align: left; cursor: pointer; color: var(--ink); font-size: 13px; text-decoration: none; } .ds.ds .ds-pi:hover, .ds.ds .ds-pi.on { background: var(--bg); } .ds.ds .ds-pi small { display: block; color: var(--mut); font-size: 12px; } .ds.ds .ds-pi > i { width: 8px; height: 8px; border-radius: 50%; margin-top: 6px; background: var(--blue); flex-shrink: 0; } .ds.ds .ds-pi > i.bad { background: var(--red); } .ds.ds .ds-pi > i.warn { background: #e0a800; } .ds.ds .ds-pi > i.off { background: #c3ccd6; } .ds.ds .ds-pi > svg { color: var(--mut); margin-top: 1px; flex-shrink: 0; } .ds.ds .ds-pi time { margin-left: auto; color: var(--mut); font-size: 12px; white-space: nowrap; }
@keyframes ds-in { from { opacity: 0; transform: translateY(-4px); } }
.ds.ds .page-content { flex: 1; padding: 20px 22px 40px; width: 100%; max-width: 1680px; }
.ds.ds .page-description { color: var(--mut); font-size: 13.5px; margin: 0 0 10px; max-width: 90ch; }
.ds.ds .subpage { display: block; }
.ds.ds .seg-tabs { display: flex; gap: 2px; overflow-x: auto; border-bottom: 1px solid var(--line); margin: -8px 0 14px; scrollbar-width: none; } .ds.ds .seg-tabs::-webkit-scrollbar { display: none; }
.ds.ds .seg-tab { border: 0; background: none; padding: 11px 13px 10px; font-size: 13.5px; font-weight: 500; color: var(--mut); cursor: pointer; white-space: nowrap; border-bottom: 2px solid transparent; margin-bottom: -1px; display: inline-flex; gap: 7px; align-items: center; border-radius: 0; } .ds.ds .seg-tab:hover { color: var(--ink); } .ds.ds .seg-tab.on { color: var(--blue); border-bottom-color: var(--blue); font-weight: 600; }

/* ---- karty a panely ---- */
.ds.ds .panel { display: block; background: var(--card); border: 1px solid var(--line); border-radius: var(--r); box-shadow: var(--sh); padding: 16px 18px; margin: 0; min-width: 0; } .ds.ds .subpage-panel { margin-top: 14px; }
.ds.ds .panel-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin: 0 0 13px; } .ds.ds .panel-heading > div:first-child { flex: 1 1 260px; min-width: 0; }
.ds.ds .panel-heading h2, .ds.ds .section-heading h2 { color: var(--ink); font-size: 15px; font-weight: 600; margin: 0; } .ds.ds .panel-heading p, .ds.ds .section-heading p { margin: 3px 0 0; color: var(--mut); font-size: 13px; max-width: 95ch; }
.ds.ds .section-heading { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; margin: 24px 0 12px; }
.ds.ds .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
.ds.ds .stat-card { background: #fff; border: 1px solid var(--line); border-radius: var(--r); box-shadow: var(--sh); padding: 13px 15px; min-width: 0; }
.ds.ds .stat-top { display: flex; justify-content: space-between; align-items: center; color: var(--mut); font-size: 12.5px; font-weight: 500; } .ds.ds .stat-icon { width: 22px; height: 22px; border-radius: 6px; display: grid; place-items: center; font-size: 11px; font-weight: 600; background: var(--bg); color: var(--mut); }
.ds.ds .stat-value { font-size: 22px; font-weight: 600; color: var(--ink); margin: 4px 0 1px; font-variant-numeric: tabular-nums; } .ds.ds .stat-value small { font-size: 14px; color: var(--mut); font-weight: 500; } .ds.ds .stat-foot { font-size: 12.5px; color: var(--mut); } .ds.ds .positive { color: var(--ok); } .ds.ds .muted, .ds.ds .muted-text { color: var(--mut); } .ds.ds .muted-text { font-size: 13px; }
.ds.ds .stats-grid + .coverage, .ds.ds .coverage + .stats-grid { margin-top: 12px; }
.ds.ds .coverage { display: grid; grid-template-columns: repeat(auto-fill, minmax(178px, 1fr)); gap: 10px; }
.ds.ds .coverage-item { border: 1px solid var(--line); border-radius: 8px; background: #fff; padding: 10px 12px; display: flex; flex-direction: column; gap: 2px; min-width: 0; font-size: 12.5px; color: var(--mut); } .ds.ds .coverage-item > strong { font-size: 15px; font-weight: 600; color: var(--ink); font-variant-numeric: tabular-nums; } .ds.ds .coverage-item > span { font-size: 12.5px; } .ds.ds .coverage-item.low { border-color: #efb4be; background: #fff8f9; } .ds.ds .coverage-item.low > strong { color: var(--red); }
.ds.ds .crew-block { padding: 13px 0; border-top: 1px solid var(--line2); } .ds.ds .crew-block:first-of-type { border-top: 0; } .ds.ds .crew-block > h3 { font-size: 13.5px; font-weight: 600; margin: 0 0 9px; }
.ds.ds .main-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(280px, 1fr); gap: 14px; margin-top: 14px; align-items: start; } .ds.ds .bottom-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; margin-top: 14px; }
.ds.ds .empty-employees { padding: 20px 14px; text-align: center; color: var(--mut); font-size: 13.5px; border: 1px dashed #cbd3dc; border-radius: 8px; background: #fafbfc; }
.ds.ds .finance-line { display: flex; justify-content: space-between; gap: 14px; padding: 9px 0; border-bottom: 1px solid var(--line2); font-size: 13.5px; } .ds.ds .finance-line > strong { font-weight: 600; font-variant-numeric: tabular-nums; } .ds.ds .finance-line.total { border-bottom: 0; border-top: 2px solid var(--line); font-size: 14.5px; } .ds.ds .expense { color: var(--red); }
.ds.ds .finance-button { background: #fff; border: 1px solid #c9d1da; border-radius: var(--rs); padding: 7px 13px; font-size: 13px; font-weight: 500; cursor: pointer; margin-top: 12px; color: var(--ink); } .ds.ds .finance-button:hover { background: var(--bg); } .ds.ds .finance-symbol { width: 28px; height: 28px; border-radius: 7px; display: grid; place-items: center; background: var(--ok-l); color: var(--ok); font-size: 13px; }
.ds.ds .event-row { display: flex; gap: 11px; padding: 10px 0; border-bottom: 1px solid var(--line2); font-size: 13.5px; } .ds.ds .event-row strong, .ds.ds .event-row small { display: block; } .ds.ds .event-row small { color: var(--mut); font-size: 12.5px; } .ds.ds .event-row time { color: var(--mut); font-size: 12.5px; white-space: nowrap; } .ds.ds .event-icon { width: 28px; height: 28px; border-radius: 7px; display: grid; place-items: center; background: var(--bg); flex-shrink: 0; } .ds.ds .event-red { background: var(--red-l); color: var(--red); }
.ds.ds .task-item { display: flex; align-items: center; gap: 11px; width: 100%; padding: 10px 6px; border: 0; border-top: 1px solid var(--line2); background: none; text-align: left; cursor: pointer; } .ds.ds .task-item:hover { background: #f8f9fb; } .ds.ds .task-item > span:nth-child(2) { flex: 1; min-width: 0; } .ds.ds .task-item strong { display: block; font-size: 13.5px; font-weight: 500; color: var(--ink); } .ds.ds .task-item small { display: block; font-size: 12.5px; color: var(--mut); } .ds.ds .task-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--red); flex-shrink: 0; } .ds.ds .task-dot.normal { background: #29a35a; } .ds.ds .task-dot:is(.gold, .medium, .orange, .warn) { background: #e0a800; } .ds.ds .task-arrow { color: var(--mut); } .ds.ds .task-count { background: var(--bg); border-radius: 20px; padding: 2px 10px; font-size: 12.5px; font-weight: 600; }
.ds.ds .status-pill, .ds.ds .live-tag { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 500; color: var(--ok); background: var(--ok-l); border-radius: 20px; padding: 3px 11px; }

/* ---- tlačítka ---- */
.ds.ds :is(.start-button, .skip-button, .dismiss-button, .speed-button) { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 34px; padding: 6px 13px; border-radius: var(--rs); font-size: 13px; font-weight: 500; line-height: 1.25; cursor: pointer; border: 1px solid #c9d1da; background: #fff; color: var(--ink); transition: background .12s, border-color .12s; }
.ds.ds :is(.skip-button, .speed-button):hover { background: var(--bg); border-color: #aab5c1; }
.ds.ds .start-button { background: var(--blue); border-color: var(--blue); color: #fff; } .ds.ds .start-button:hover { background: var(--blue-d); border-color: var(--blue-d); }
.ds.ds .dismiss-button { color: var(--red); border-color: #e6a9b4; } .ds.ds .dismiss-button:hover { background: var(--red-l); }
.ds.ds .speed-button.selected { background: var(--blue-l); border-color: var(--blue); color: var(--blue-d); font-weight: 600; }
.ds.ds :is(.start-button, .skip-button, .dismiss-button, .speed-button, .finance-button):disabled { opacity: .48; cursor: not-allowed; }
.ds.ds .text-button { border: 0; background: none; color: var(--blue); font-size: 13px; font-weight: 500; cursor: pointer; padding: 5px 4px; } .ds.ds .text-button:hover { text-decoration: underline; }
.ds.ds .icon-button { width: 34px; height: 34px; border: 1px solid var(--line); border-radius: var(--rs); background: #fff; cursor: pointer; }
.ds.ds .time-controls { display: flex; flex-wrap: wrap; gap: 7px; align-items: center; } .ds.ds .toolbar { display: flex; flex-wrap: wrap; gap: 9px; align-items: center; margin: 0 0 13px; } .ds.ds .toolbar > input { flex: 1 1 220px; max-width: 420px; }
.ds.ds .add-row { display: flex; flex-wrap: wrap; gap: 9px; align-items: flex-end; padding: 9px 0; border-bottom: 1px solid var(--line2); }
.ds.ds :is(.assign-select, .status-select) { font: inherit; font-size: 13px; color: var(--ink); background: #fff; border: 1px solid #c9d1da; border-radius: var(--rs); padding: 6px 9px; min-height: 34px; max-width: 100%; }
.ds.ds .employee-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; align-items: end; } .ds.ds .employee-form label { display: grid; gap: 5px; font-size: 12.5px; font-weight: 500; color: var(--ink2); } .ds.ds .employee-form :is(input:not([type=checkbox]), select, textarea) { width: 100%; }

/* ---- tabulky ---- */
.ds.ds .employee-table { display: block; border: 1px solid var(--line); border-radius: 8px; overflow-x: auto; background: #fff; }
.ds.ds .table-header, .ds.ds .employee-row { display: grid; grid-template-columns: minmax(190px, 2fr) repeat(4, minmax(110px, 1fr)); gap: 12px; align-items: center; padding: 10px 14px; min-width: 0; }
.ds.ds .table-header { background: #f6f7f9; border-bottom: 1px solid var(--line); padding-block: 8px; } .ds.ds .table-header > span { display: block; font-size: 12px; font-weight: 500; color: var(--mut); text-transform: lowercase; letter-spacing: 0; } .ds.ds .table-header > span::first-letter { text-transform: uppercase; }
.ds.ds .employee-row { border-bottom: 1px solid var(--line2); font-size: 13.5px; background: #fff; transition: background .1s; } .ds.ds .employee-row:last-child { border-bottom: 0; } .ds.ds .employee-row:hover { background: #f5f8fc; }
.ds.ds .employee-name { display: flex; align-items: center; gap: 11px; min-width: 0; } .ds.ds .employee-name > div:last-child { min-width: 0; } .ds.ds .employee-name strong { font-weight: 600; color: var(--ink); display: block; } .ds.ds .employee-name div > span { display: block; font-size: 12.5px; color: var(--mut); } .ds.ds .employee-name :is(h2, p) { margin: 0; } .ds.ds .employee-name p { color: var(--mut); font-size: 13px; }
.ds.ds .employee-avatar { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 600; background: #e4ebf3; color: var(--blue-d); flex-shrink: 0; }
.ds.ds .employee-role { font-size: 13px; color: var(--ink2); min-width: 0; } .ds.ds .employee-row strong { font-size: 13.5px; } .ds.ds .employee-pay strong { display: block; color: var(--ink); font-weight: 600; font-variant-numeric: tabular-nums; } .ds.ds .employee-pay span { display: block; font-size: 12.5px; color: var(--mut); }
.ds.ds .employee-status { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 500; border-radius: 20px; padding: 3px 10px; background: #edf0f3; color: var(--ink2); white-space: nowrap; } .ds.ds .employee-status i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; } .ds.ds .employee-status:is(.working, .active) { background: var(--ok-l); color: var(--ok); } .ds.ds .employee-status:is(.sick, .nemoc) { background: var(--red-l); color: var(--red); } .ds.ds .employee-status:is(.vacation, .away, .leave) { background: var(--warn-l); color: var(--warn); }
.ds.ds .performance { display: flex; align-items: center; gap: 9px; min-width: 0; } .ds.ds .performance small { font-size: 12.5px; color: var(--mut); white-space: nowrap; } .ds.ds .performance-track { flex: 1; height: 6px; min-width: 40px; border-radius: 4px; background: #e5e9ee; overflow: hidden; } .ds.ds .performance-track span { display: block; height: 100%; background: var(--blue); border-radius: 4px; }
.ds.ds .dt-w { border: 1px solid var(--line); border-radius: 8px; overflow: auto; background: #fff; } .ds.ds .dt { width: 100%; border-collapse: collapse; font-size: 13.5px; }
.ds.ds .dt th { position: sticky; top: 0; background: #f6f7f9; text-align: left; font-size: 12px; font-weight: 500; color: var(--mut); padding: 0; border-bottom: 1px solid var(--line); white-space: nowrap; z-index: 1; } .ds.ds .dt th > button, .ds.ds .dt th > span { display: flex; align-items: center; gap: 4px; width: 100%; padding: 9px 13px; border: 0; background: none; color: inherit; font: inherit; } .ds.ds .dt th > button { cursor: pointer; } .ds.ds .dt th > button:hover { color: var(--ink); } .ds.ds .dt th i { font-style: normal; font-size: 10px; opacity: .45; } .ds.ds .dt th[aria-sort=ascending] i, .ds.ds .dt th[aria-sort=descending] i { opacity: 1; color: var(--blue); }
.ds.ds .dt td { padding: 10px 13px; border-bottom: 1px solid var(--line2); vertical-align: middle; } .ds.ds .dt tr:last-child td { border-bottom: 0; } .ds.ds .dt tbody tr:hover td { background: #f5f8fc; } .ds.ds .dt tr[tabindex] { cursor: pointer; } .ds.ds .dt .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; } .ds.ds .dt th.num > * { justify-content: flex-end; } .ds.ds .dt td small { display: block; color: var(--mut); font-size: 12.5px; } .ds.ds .dt td strong { font-weight: 600; } .ds.ds .dt .act { width: 44px; padding: 4px 8px; }
.ds.ds .dt-b { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 11px; } .ds.ds .dt-b input { flex: 1 1 200px; max-width: 360px; }
.ds.ds .pg { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; justify-content: space-between; padding: 10px 2px 0; font-size: 12.5px; color: var(--mut); } .ds.ds .pg div { display: flex; gap: 4px; align-items: center; } .ds.ds .pg button { min-width: 32px; height: 32px; border: 1px solid var(--line); border-radius: 7px; background: #fff; cursor: pointer; color: var(--ink2); font-size: 13px; } .ds.ds .pg button:hover:not(:disabled) { background: var(--bg); } .ds.ds .pg button:disabled { opacity: .4; cursor: default; } .ds.ds .pg button.on { background: var(--blue); border-color: var(--blue); color: #fff; }
.ds-menu { position: fixed; z-index: 950; min-width: 190px; background: #fff; border: 1px solid #dfe4ea; border-radius: 9px; box-shadow: 0 12px 32px rgba(23,32,43,.16); padding: 5px; animation: ds-in .12s ease-out; font: 13.5px/1.4 "IBM Plex Sans", "Segoe UI", system-ui, sans-serif; } .ds-menu button { display: block; width: 100%; text-align: left; border: 0; background: none; border-radius: 6px; padding: 8px 11px; font: inherit; color: #17202b; cursor: pointer; } .ds-menu button:hover, .ds-menu button:focus-visible { background: #f2f4f6; outline: none; } .ds-menu button.bad { color: #c8102e; } .ds-menu button:disabled { opacity: .45; cursor: default; }

/* ---- hlášky a okna ---- */
.ds.ds .notice-bar { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); z-index: 400; display: flex; align-items: center; gap: 11px; width: max-content; max-width: min(640px, calc(100vw - 28px)); background: var(--side); color: #fff; border-radius: 10px; padding: 11px 10px 11px 16px; font-size: 13.5px; box-shadow: var(--sh2); animation: ds-up .18s ease-out; } .ds.ds .notice-bar .notice-symbol { color: var(--yel); display: grid; } .ds.ds .notice-bar > span:nth-child(2) { display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; } .ds.ds .notice-bar button { border: 0; background: none; color: #aab5c1; font-size: 18px; width: 32px; height: 32px; cursor: pointer; flex-shrink: 0; } @keyframes ds-up { from { opacity: 0; transform: translate(-50%, 8px); } }
.ds-ov { position: fixed; inset: 0; z-index: 960; background: rgba(18,24,32,.5); display: grid; place-items: center; padding: 16px; animation: ds-fade .15s; font: 14px/1.5 "IBM Plex Sans", "Segoe UI", system-ui, sans-serif; color: #17202b; } .ds-ov.out { opacity: 0; transition: opacity .13s; } @keyframes ds-fade { from { opacity: 0; } }
.ds-dlg { background: #fff; border-radius: 12px; width: min(440px, 100%); padding: 20px 22px 18px; box-shadow: 0 20px 50px rgba(18,24,32,.3); animation: ds-pop .16s ease-out; } .ds-dlg h2 { margin: 0 0 8px; font-size: 16.5px; font-weight: 600; } .ds-dlg p { margin: 0 0 18px; white-space: pre-wrap; color: #3d4957; max-height: 50vh; overflow: auto; } .ds-dlg div { display: flex; justify-content: flex-end; gap: 9px; } .ds-dlg button { min-height: 38px; padding: 7px 16px; border-radius: 7px; border: 1px solid #c9d1da; background: #fff; font: inherit; font-weight: 500; cursor: pointer; color: #17202b; } .ds-dlg button.ok { background: #0050aa; border-color: #0050aa; color: #fff; } .ds-dlg.bad button.ok { background: #c8102e; border-color: #c8102e; } .ds-dlg button:focus-visible { outline: 2px solid #0050aa; outline-offset: 2px; } @keyframes ds-pop { from { opacity: 0; transform: translateY(8px); } }
.ds-search { align-items: start; padding-top: 11vh; } .ds-sbox { background: #fff; border-radius: 12px; width: min(620px, 100%); box-shadow: 0 20px 50px rgba(18,24,32,.3); overflow: hidden; } .ds-sbox > input { width: 100%; box-sizing: border-box; border: 0; border-bottom: 1px solid #edf0f3; padding: 16px 18px; font: inherit; font-size: 16px; outline: none; } .ds-sbox > div { max-height: 56vh; overflow: auto; padding: 6px; } .ds-sbox h4 { margin: 9px 11px 4px; font-size: 12px; font-weight: 500; color: #626f7e; } .ds-sbox button { display: flex; justify-content: space-between; gap: 14px; width: 100%; border: 0; background: none; border-radius: 7px; padding: 9px 11px; font: inherit; text-align: left; cursor: pointer; color: #17202b; } .ds-sbox button.on { background: #e8f0f9; } .ds-sbox small { color: #626f7e; white-space: nowrap; } .ds-sbox p { padding: 20px; text-align: center; color: #626f7e; margin: 0; }

/* ---- sjednocení starších obrazovek ---- */
.ds.ds :is(.farewell-backdrop) { position: fixed; inset: 0; background: rgba(18,24,32,.5); display: grid; place-items: center; z-index: 900; padding: 16px; } .ds.ds .farewell-modal { background: #fff; border-radius: 12px; width: min(560px, 100%); max-height: 88vh; overflow: auto; padding: 20px 22px; } .ds.ds .farewell-head { display: flex; gap: 14px; } .ds.ds .farewell-head :is(h2, p) { margin: 0; } .ds.ds .farewell-list { display: grid; gap: 9px; margin: 14px 0; } .ds.ds .farewell-msg { background: var(--bg); border-radius: 8px; padding: 9px 12px; } .ds.ds .farewell-msg b { display: block; } .ds.ds .farewell-foot { display: flex; justify-content: flex-end; gap: 8px; }
.ds.ds :is(.wo-table, .ord, .wo, .trn-section, .rz-tw) th, .ds.ds .panel th { text-transform: none; letter-spacing: 0; font-size: 12px; font-weight: 500; color: var(--mut); }
.ds.ds .panel table:not(.dt) tbody tr:hover > td { background: #f5f8fc; }
.ds.ds .sch-table { width: 100%; border-collapse: collapse; font-size: 13px; } .ds.ds .sch-table :is(th, td) { padding: 6px 8px; border-bottom: 1px solid var(--line2); text-align: left; }
.ds.ds .mg-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; } .ds.ds .mg-tile, .ds.ds .transfer-card { border: 1px solid var(--line); border-radius: var(--r); background: #fff; padding: 15px; } .ds.ds .transfer-card { margin-top: 14px; } .ds.ds .mg-tile-top { display: flex; gap: 10px; align-items: center; }
.ds.ds .placeholder-panel { text-align: center; padding: 40px; } .ds.ds .footer { display: flex; justify-content: space-between; color: var(--mut); font-size: 12px; margin-top: 26px; }
.ds.ds .pln { grid-template-columns: minmax(0, 1fr); } .ds.ds .pln-card { border-radius: var(--r); border-color: var(--line); }
.ds.ds .ord-box.dark { background: var(--blue-d); } .ds.ds :is(.pln-btn, .trn-btn, .ord-btn, .rep-btn).primary { background: var(--blue); border-color: var(--blue); color: #fff; }

/* ---- dashboard ---- */
.ds.ds .stats-grid.k6 { grid-template-columns: repeat(6, minmax(0, 1fr)); }
.ds.ds .db { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 14px; } .ds.ds .db > .panel { margin: 0; } .ds.ds .db .c4 { grid-column: span 4; } .ds.ds .db .c5 { grid-column: span 5; } .ds.ds .db .c7 { grid-column: span 7; } .ds.ds .db .c8 { grid-column: span 8; } .ds.ds .db .c12 { grid-column: 1 / -1; }
.ds.ds .db-col { display: grid; gap: 14px; align-content: start; grid-template-columns: minmax(0, 1fr); } .ds.ds .db-col > .panel { margin: 0; }
.ds.ds .db-act small { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.ds.ds .db-h { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; } .ds.ds .db-h > div:first-child { flex: 1; min-width: 200px; } .ds.ds .db-h h2 { font-size: 19px; font-weight: 600; margin: 0; } .ds.ds .db-h p { margin: 2px 0 0; color: var(--mut); font-size: 13.5px; }
.ds.ds .db-crew { display: grid; } .ds.ds .db-p { display: flex; align-items: center; gap: 10px; padding: 7px 0; border-bottom: 1px solid var(--line2); font-size: 13.5px; } .ds.ds .db-p:last-child { border: 0; } .ds.ds .db-p > div { flex: 1; min-width: 0; } .ds.ds .db-p b { font-weight: 500; display: block; } .ds.ds .db-p small { color: var(--mut); font-size: 12.5px; } .ds.ds .db-p .ds-av { width: 30px; height: 30px; font-size: 11px; background: #e4ebf3; color: var(--blue-d); }
.ds.ds .db-bar { display: flex; gap: 2px; height: 12px; border-radius: 6px; overflow: hidden; margin: 4px 0 12px; } .ds.ds .db-leg { display: grid; gap: 1px; } .ds.ds .db-leg button { display: flex; align-items: center; gap: 9px; border: 0; background: none; padding: 7px 4px; border-radius: 6px; cursor: pointer; font-size: 13.5px; color: var(--ink); text-align: left; } .ds.ds .db-leg button:hover { background: var(--bg); } .ds.ds .db-leg i { width: 10px; height: 10px; border-radius: 3px; } .ds.ds .db-leg b { margin-left: auto; font-weight: 600; font-variant-numeric: tabular-nums; }
.ds.ds .db-act { display: grid; grid-template-columns: 46px 1fr; font-size: 13.5px; padding: 8px 0; border-bottom: 1px solid var(--line2); } .ds.ds .db-act:last-child { border: 0; } .ds.ds .db-act time { color: var(--mut); font-variant-numeric: tabular-nums; font-size: 12.5px; padding-top: 1px; } .ds.ds .db-act b { font-weight: 500; display: block; } .ds.ds .db-act small { color: var(--mut); font-size: 12.5px; }

/* ---- profil zaměstnance ---- */
.ds.ds .pf { display: grid; grid-template-columns: auto 1fr auto; gap: 20px; align-items: center; } .ds.ds .pf h2 { font-size: 21px; font-weight: 600; margin: 0; } .ds.ds .pf dl { display: flex; flex-wrap: wrap; gap: 8px 26px; margin: 12px 0 0; } .ds.ds .pf dt { font-size: 12px; color: var(--mut); } .ds.ds .pf dd { margin: 1px 0 0; font-weight: 500; font-size: 13.5px; }

/* ---- tmavý režim: levý panel zůstává tmavý, převrací se jen pracovní plocha ---- */
.ds.ds.app-shell.sms-dark { filter: none; background: #191c20; } .ds.ds.sms-dark > .ds-work { filter: invert(.9) hue-rotate(180deg); background: #f2f4f6; }

/* ---- tablet a mobil ---- */
@media (max-width: 1360px) { .ds.ds .stats-grid.k6 { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 1240px) { .ds.ds .ds-date small, .ds.ds .ds-store small { display: none; } .ds.ds .ds-store { height: 36px; } .ds.ds .db :is(.c4, .c5, .c7, .c8) { grid-column: span 6; } .ds.ds .db .c8, .ds.ds .db .c7 { grid-column: 1 / -1; } }
@media (max-width: 900px) {
  .ds.ds.app-shell, .ds.ds.app-shell.is-mini { grid-template-columns: minmax(0, 1fr); }
  .ds.ds .ds-work { grid-column: 1; }
  .ds.ds .ds-side { position: fixed; left: 0; top: 0; bottom: 0; width: 264px; height: 100dvh; transform: translateX(-102%); transition: transform .2s ease; visibility: hidden; } .ds.ds.app-shell.is-open .ds-side { transform: none; visibility: visible; } .ds.ds.app-shell.is-open .ds-side { transform: none; visibility: visible; }
  .ds.ds.app-shell.is-open .ds-scrim { display: block; position: fixed; inset: 0; background: rgba(18,24,32,.5); z-index: 55; border: 0; }
  .ds.ds .ds-top { padding: 0 10px; gap: 5px; } .ds.ds .ds-date, .ds.ds .ds-store { display: none; } .ds.ds .ds-top .ttl { flex: 1; } .ds.ds .ds-find { flex: 0 0 36px; width: 36px; margin: 0; padding: 0; justify-content: center; border: 0; background: none; } .ds.ds .ds-find :is(span, kbd) { display: none; } .ds.ds .ds-pop { position: fixed; right: 12px; top: 56px; }
  .ds.ds .page-content { padding: 16px 12px 90px; } .ds.ds .notice-bar { left: 12px; right: 12px; bottom: 12px; width: auto; max-width: none; transform: none; animation: ds-fade .18s; } .ds.ds .main-grid { grid-template-columns: minmax(0, 1fr); } .ds.ds .panel { padding: 14px; }
}
@media (max-width: 680px) {
  .ds.ds .db > * { grid-column: 1 / -1 !important; } .ds.ds .stats-grid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; } .ds.ds .stat-value { font-size: 18px; } .ds.ds .coverage { grid-template-columns: repeat(2, minmax(0, 1fr)); } .ds.ds .bottom-grid { grid-template-columns: minmax(0, 1fr); }
  .ds.ds .employee-table { border: 0; overflow: visible; background: none; } .ds.ds .table-header { display: none; } .ds.ds .employee-row { grid-template-columns: 1fr 1fr !important; gap: 9px 12px; border: 1px solid var(--line); border-radius: 9px; margin-bottom: 8px; padding: 12px; } .ds.ds .employee-row:last-child { border-bottom: 1px solid var(--line); } .ds.ds .employee-row > .employee-name { grid-column: 1 / -1; }
  .ds.ds .employee-row > [data-l]::before { content: attr(data-l); display: block; flex: 0 0 100%; color: var(--mut); font-size: 12px; } .ds.ds .employee-row > .performance { flex-wrap: wrap; } .ds.ds .stk-tab .employee-row > :is(.stk-fill, :last-child) { grid-column: 1 / -1; }
  .ds.ds .dt-w { border: 0; background: none; overflow: visible; } .ds.ds .dt, .ds.ds .dt tbody, .ds.ds .dt tr, .ds.ds .dt td { display: block; } .ds.ds .dt thead { display: none; } .ds.ds .dt tr { border: 1px solid var(--line); border-radius: 9px; background: #fff; margin-bottom: 8px; padding: 6px 12px; position: relative; } .ds.ds .dt td, .ds.ds .dt .num { display: flex; justify-content: space-between; gap: 14px; padding: 5px 0; border: 0; text-align: right; white-space: normal; } .ds.ds .dt td::before { content: attr(data-l); color: var(--mut); font-size: 12.5px; text-align: left; flex-shrink: 0; } .ds.ds .dt td:first-child { font-size: 14px; padding-right: 36px; text-align: left; justify-content: flex-start; } .ds.ds .dt td:first-child::before { content: none; } .ds.ds .dt td.act { position: absolute; top: 5px; right: 6px; width: auto; } .ds.ds .dt td.act::before { content: none; }
  .ds.ds .pln { grid-template-columns: minmax(0, 1fr); } .ds.ds .pln-card { min-width: 0; padding: 14px; } .ds.ds .pln-head { flex-wrap: wrap; } .ds.ds .pln-head > * { min-width: 0; max-width: 100%; }
  .ds.ds .pf { grid-template-columns: auto 1fr; } .ds.ds .pf > :last-child { grid-column: 1 / -1; } .ds.ds :is(.start-button, .skip-button, .dismiss-button, .speed-button) { min-height: 40px; }
  .ds.ds :is(input:not([type=checkbox]):not([type=radio]), select, textarea) { font-size: 16px !important; }
}
@media (prefers-reduced-motion: reduce) { .ds.ds *, .ds-ov, .ds-dlg, .ds-menu { animation: none !important; transition: none !important; } }
@media print { .ds.ds .ds-side, .ds.ds .ds-top, .ds.ds .notice-bar { display: none !important; } .ds.ds.app-shell { display: block; } .ds.ds.sms-dark > .ds-work { filter: none; } }

/* ---- zbytky starého globals.css, které by jinak prosákly ---- */
.ds.ds .panel-heading h2::before { content: none; }
.ds.ds .ds-work .seg-tabs .seg-tab span { background: var(--red) !important; }
.ds.ds.sms-dark > div > :is([role=dialog], [role=alertdialog]):not([class]) { filter: invert(.9) hue-rotate(180deg); box-shadow: none !important; }`;

/* ---------- Ikony (čárové, jednotná tloušťka) ---------- */
const P: Record<string, string> = {
  home: "M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z", task: "M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 3h6v4H9zM9 14l2 2 4-4",
  store: "M3 9l1.5-5h15L21 9M4 9v11h16V9M3 9h18M9 20v-6h6v6", people: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  plan: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 14h3M8 18h6", box: "M21 8l-9-5-9 5v8l9 5 9-5V8zM3.3 7.5L12 12.5l8.7-5M12 22v-9.5",
  money: "M3 3v18h18M8 17v-5M13 17V8M18 17v-9M7 8l5-4 4 2 5-4", check: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4", wrench: "M14.7 6.3a4 4 0 0 0-5.4 5.1L3 17.7V21h3.3l6.3-6.3a4 4 0 0 0 5.1-5.4l-2.6 2.6-2.4-.6-.6-2.4z",
  chat: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM8 9h8M8 13h5", report: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5", office: "M3 7h18v13H3zM8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18",
  gear: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6", phone: "M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM9 7h6M9 10h6M11 18h2",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3", bell: "M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0", menu: "M4 6h16M4 12h16M4 18h16", fold: "M3 4h18v16H3zM9 4v16M16 10l-2 2 2 2",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z", sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4", dots: "M12 6h.01M12 12h.01M12 18h.01", star: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.200l1-6.2L3 9.600l6.200-.9z", info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
};
export type IcName = keyof typeof P;
export const Ic = ({ n, s = 18 }: { n: string; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={n === "dots" ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n] ?? P.info} /></svg>
);
const isDark = () => typeof document !== "undefined" && !!document.querySelector(".sms-dark");
const darkStyle = (): React.CSSProperties | undefined => (isDark() ? { filter: "invert(.9) hue-rotate(180deg)" } : undefined);

/* ---------- Postranní menu ---------- */
export type SideItem = { key: string; label: string; icon: string; n?: number; hot?: boolean; on?: boolean; run?: () => void; href?: string; title?: string };
export function Sidebar({ groups, foot, onNav }: { groups: { cap: string; items: SideItem[] }[]; foot: SideItem[]; onNav: () => void }) {
  const row = (x: SideItem) => {
    const inner = <><Ic n={x.icon} /><span>{x.label}</span>{!!x.n && <em className={`ds-n${x.hot ? " hot" : ""}`}>{x.n > 99 ? "99+" : x.n}</em>}</>;
    return x.href ? <a key={x.key} className="ds-item" href={x.href} target="_blank" rel="noreferrer" title={x.title ?? x.label}>{inner}</a>
      : <button key={x.key} type="button" className={`ds-item${x.on ? " on" : ""}`} aria-current={x.on ? "page" : undefined} title={x.title ?? x.label} onClick={() => { x.run?.(); onNav(); }}>{inner}</button>;
  };
  return (
    <aside className="ds-side" id="ds-side" aria-label="Hlavní menu">
      <div className="ds-brand"><div className="ds-mark"><Ic n="store" s={19} /></div><div><b>Store Manager</b><small>Řízení prodejny</small></div></div>
      <nav className="ds-nav">{groups.map((g) => <div key={g.cap}><div className="ds-cap">{g.cap}</div>{g.items.map(row)}</div>)}</nav>
      <div className="ds-foot">{foot.map(row)}</div>
    </aside>
  );
}

/* ---------- Horní panel ---------- */
export type Alert = { key: string; text: string; sub?: string; tone?: "bad" | "warn" | "info"; time?: string; run?: () => void };
export function Topbar(p: { title: string; sub: string; store: string; city: string; open: boolean; storeTitle: string; onStore: () => void; date: string; clock: string; dark: boolean; onDark: () => void; onMenu: () => void; onFold: () => void; onSearch: () => void; alerts: Alert[]; events: Alert[]; user: string; role: string; photo?: string; menu: { label: string; icon: string; run: () => void }[] }) {
  const [pop, setPop] = useState<"" | "bell" | "me">("");
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!pop) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setPop(""); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setPop(""); };
    document.addEventListener("mousedown", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [pop]);
  const item = (a: Alert, off?: boolean) => <button key={a.key} type="button" className="ds-pi" onClick={() => { if (a.run) { a.run(); setPop(""); } }}><i className={off ? "off" : a.tone === "bad" ? "bad" : a.tone === "warn" ? "warn" : ""} /><span>{a.text}{a.sub && <small>{a.sub}</small>}</span>{a.time && <time>{a.time}</time>}</button>;
  const ini = p.user.split(" ").map((x) => x[0]).slice(0, 2).join("");
  return (
    <header className="ds-top">
      <button type="button" className="ds-ib" onClick={() => (window.innerWidth <= 900 ? p.onMenu() : p.onFold())} aria-label="Menu" aria-controls="ds-side" title="Sbalit nebo rozbalit menu"><Ic n="menu" /></button>
      <div className="ttl"><h1>{p.title}</h1><small>{p.sub}</small></div>
      <button type="button" className="ds-find" onClick={p.onSearch} aria-label="Hledat v systému"><Ic n="search" s={17} /><span>Hledat stránku, člověka, zboží…</span><kbd>Ctrl K</kbd></button>
      <button type="button" className="ds-store" title={p.storeTitle} onClick={p.onStore}><i className={p.open ? "" : "off"} /><span><b>{p.store}</b><small>{p.city} · {p.open ? "otevřeno" : "zavřeno"}</small></span></button>
      <div className="ds-date"><b>{p.clock}</b><small>{p.date}</small></div>
      <div ref={ref} style={{ display: "flex", gap: 6, alignItems: "center", position: "relative" }}>
        <button type="button" className="ds-ib" aria-label={`Upozornění: ${p.alerts.length}`} aria-expanded={pop === "bell"} onClick={() => setPop(pop === "bell" ? "" : "bell")}><Ic n="bell" />{p.alerts.length > 0 && <span className="dot">{p.alerts.length}</span>}</button>
        <button type="button" className="ds-me" aria-label="Můj účet" aria-expanded={pop === "me"} onClick={() => setPop(pop === "me" ? "" : "me")}><span className="ds-av">{p.photo ? <img src={p.photo} alt="" /> : ini}</span></button>
        {pop === "bell" && <div className="ds-pop"><header><b>Upozornění</b><small>{p.alerts.length ? `${p.alerts.length} k řešení` : "vše vyřízené"}</small></header><div>
          {p.alerts.length ? p.alerts.map((a) => item(a)) : <div className="ds-pi" style={{ cursor: "default" }}><i className="off" /><span>Nic nečeká na vyřízení.</span></div>}
          {p.events.length > 0 && <><div className="ds-pi" style={{ cursor: "default", paddingBottom: 2 }}><small>Poslední události</small></div>{p.events.slice(0, 6).map((a) => item(a, true))}</>}</div></div>}
        {pop === "me" && <div className="ds-pop" style={{ width: 250 }}><header><span><b>{p.user}</b><small style={{ display: "block" }}>{p.role}</small></span></header><div>
          <button type="button" className="ds-pi" onClick={() => { p.onDark(); setPop(""); }}><Ic n={p.dark ? "sun" : "moon"} s={17} /><span>{p.dark ? "Světlý režim" : "Tmavý režim"}</span></button>
          {p.menu.map((m) => <button key={m.label} type="button" className="ds-pi" onClick={() => { m.run(); setPop(""); }}><Ic n={m.icon} s={17} /><span>{m.label}</span></button>)}</div></div>}
      </div>
    </header>
  );
}

/* ---------- Hledání napříč systémem (Ctrl K) ---------- */
export type Hit = { group: string; label: string; sub?: string; run: () => void };
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export function SearchBox({ hits, onClose }: { hits: Hit[]; onClose: () => void }) {
  const [q, setQ] = useState(""), [i, setI] = useState(0);
  const idx = useMemo(() => hits.map((h) => ({ h, t: norm(`${h.label} ${h.sub ?? ""} ${h.group}`) })), [hits]);
  const found = useMemo(() => {
    const w = norm(q).split(/\s+/).filter(Boolean), l = w.length ? idx.filter((x) => w.every((y) => x.t.includes(y))).sort((a, b) => Number(!norm(a.h.label).startsWith(w[0])) - Number(!norm(b.h.label).startsWith(w[0]))) : idx.filter((x) => x.h.group === "Stránky");
    const per: Record<string, Hit[]> = {};
    l.forEach(({ h }) => { (per[h.group] ??= []).length < (w.length ? 7 : 14) && per[h.group].push(h); });
    return Object.entries(per);
  }, [q, idx]);
  const flat = found.flatMap(([, l]) => l), cur = Math.min(i, flat.length - 1);
  const go = (h?: Hit) => { if (h) { h.run(); onClose(); } };
  useEffect(() => { document.getElementById("ds-hit-on")?.scrollIntoView({ block: "nearest" }); }, [cur]);
  return createPortal(
    <div className="ds-ov ds-search" style={darkStyle()} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ds-sbox" role="dialog" aria-modal="true" aria-label="Hledání">
        <input autoFocus value={q} placeholder="Hledat stránku, zaměstnance, zboží, úkol, závadu, e-mail…" aria-label="Hledat" onChange={(e) => { setQ(e.target.value); setI(0); }}
          onKeyDown={(e) => { if (e.key === "Escape") onClose(); else if (e.key === "ArrowDown") { e.preventDefault(); setI(Math.min(flat.length - 1, cur + 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setI(Math.max(0, cur - 1)); } else if (e.key === "Enter") go(flat[cur]); }} />
        <div>{!flat.length ? <p>Nic jsme nenašli. Zkus jiné slovo.</p> : found.map(([g, l]) => <div key={g}><h4>{g}</h4>{l.map((h) => { const on = flat[cur] === h; return <button key={`${h.label}|${h.sub}`} type="button" id={on ? "ds-hit-on" : undefined} className={on ? "on" : ""} onMouseMove={() => { const k = flat.indexOf(h); if (k !== cur) setI(k); }} onClick={() => go(h)}><span>{h.label}</span>{h.sub && <small>{h.sub}</small>}</button>; })}</div>)}</div>
      </div>
    </div>, document.body);
}

/* ---------- Potvrzení důležitých akcí (místo okna prohlížeče) ---------- */
type Ask = { text: string; ok: (v: boolean) => void };
let openAsk: ((a: Ask) => void) | null = null;
export const askConfirm = (text: string): Promise<boolean> => new Promise((ok) => { if (openAsk) openAsk({ text, ok }); else ok(window.confirm(text)); });
const CZ_VALID = (el: HTMLInputElement): string => {
  const v = el.validity;
  return v.valueMissing ? (el.tagName === "SELECT" ? "Vyber jednu z možností." : "Tohle pole je potřeba vyplnit.") : v.rangeUnderflow ? `Nejmenší možná hodnota je ${el.min}.` : v.rangeOverflow ? `Největší možná hodnota je ${el.max}.` : v.badInput || v.stepMismatch ? "Zadej platné číslo." : v.tooShort ? `Zadej aspoň ${el.minLength} znaků.` : v.typeMismatch || v.patternMismatch ? "Tenhle tvar není platný." : el.validationMessage;
};
export function DesignHost() {
  const [ask, setAsk] = useState<Ask | null>(null), [out, setOut] = useState(false);
  useEffect(() => { openAsk = (a) => { setOut(false); setAsk(a); }; return () => { openAsk = null; }; }, []);
  // Chyby ve všech formulářích: česká hláška přímo pod polem místo bubliny prohlížeče.
  useEffect(() => {
    const bad = (e: Event) => {
      const el = e.target as HTMLInputElement;
      e.preventDefault();
      const first = el.form?.querySelector(":invalid:not(fieldset)");
      if (first === el) el.focus();
      el.setAttribute("aria-invalid", "true");
      let m = el.nextElementSibling;
      if (!m?.classList.contains("ds-err")) { m = document.createElement("span"); m.className = "ds-err"; m.setAttribute("role", "alert"); el.after(m); }
      m.textContent = CZ_VALID(el);
    };
    const fix = (e: Event) => {
      const el = e.target as HTMLInputElement;
      if (el.getAttribute?.("aria-invalid") !== "true" || !el.validity?.valid) return;
      el.removeAttribute("aria-invalid");
      if (el.nextElementSibling?.classList.contains("ds-err")) el.nextElementSibling.remove();
    };
    document.addEventListener("invalid", bad, true); document.addEventListener("input", fix, true); document.addEventListener("change", fix, true);
    return () => { document.removeEventListener("invalid", bad, true); document.removeEventListener("input", fix, true); document.removeEventListener("change", fix, true); };
  }, []);
  if (!ask) return null;
  const end = (v: boolean) => { if (out) return; setOut(true); window.setTimeout(() => { setAsk(null); setOut(false); ask.ok(v); }, 130); };
  const danger = /smazat|smaže|odejde|zrušit dovolenou|degradovat|ukončit|přepíše|VŠECHNA/i.test(ask.text), [head, ...rest] = ask.text.split("\n");
  const cut = !rest.length && head.includes("? ") ? head.indexOf("? ") + 1 : -1, h = cut > 0 ? head.slice(0, cut) : head, body = cut > 0 ? head.slice(cut + 1) : rest.join("\n").trim();
  return createPortal(
    <div className={`ds-ov${out ? " out" : ""}`} style={darkStyle()} onMouseDown={(e) => { if (e.target === e.currentTarget) end(false); }} onKeyDown={(e) => { if (e.key === "Escape") end(false); }}>
      <div className={`ds-dlg${danger ? " bad" : ""}`} role="alertdialog" aria-modal="true" aria-label="Potvrzení">
        {h.length <= 110 ? <h2>{h}</h2> : null}<p>{h.length <= 110 ? body : ask.text}</p>
        <div><button type="button" autoFocus={danger} onClick={() => end(false)}>Zrušit</button><button type="button" className="ok" autoFocus={!danger} onClick={() => end(true)}>{/smazat/i.test(ask.text) ? "Smazat" : "Pokračovat"}</button></div>
      </div>
    </div>, document.body);
}

/* ---------- Kontextová nabídka ---------- */
export type MenuItem = { label: string; run: () => void; bad?: boolean; off?: boolean };
export function RowMenu({ items, label = "Další akce" }: { items: MenuItem[]; label?: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement | null>(null), btn = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!at) return;
    const off = (e: Event) => { if (!box.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setAt(null); };
    const close = () => setAt(null);
    document.addEventListener("mousedown", off); window.addEventListener("scroll", close, true); window.addEventListener("resize", close);
    box.current?.querySelector("button")?.focus();
    return () => { document.removeEventListener("mousedown", off); window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
  }, [at]);
  return (<>
    <button ref={btn} type="button" className="ds-ib" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={!!at} onClick={(e) => { e.stopPropagation(); if (at) return setAt(null); const r = e.currentTarget.getBoundingClientRect(), h = items.length * 38 + 12; setAt({ x: Math.max(8, r.right - 210), y: r.bottom + h > window.innerHeight ? Math.max(8, r.top - h) : r.bottom + 4 }); }}
      onKeyDown={(e) => e.stopPropagation()}><Ic n="dots" /></button>
    {at && createPortal(<div ref={box} className="ds-menu" role="menu" style={{ left: at.x, top: at.y, width: 210, ...darkStyle() }} onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") { setAt(null); btn.current?.focus(); } if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const l = [...(box.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])], k = l.indexOf(document.activeElement as HTMLButtonElement); l[(k + (e.key === "ArrowDown" ? 1 : l.length - 1)) % l.length]?.focus(); } }}>
      {items.map((m) => <button key={m.label} type="button" role="menuitem" disabled={m.off} className={m.bad ? "bad" : ""} onClick={() => { setAt(null); m.run(); }}>{m.label}</button>)}</div>, document.body)}
  </>);
}

/* ---------- Stránkování ---------- */
export function Pager({ total, page, size, onPage, word = "položek" }: { total: number; page: number; size: number; onPage: (p: number) => void; word?: string }) {
  const n = Math.max(1, Math.ceil(total / size)), c = Math.min(page, n - 1);
  if (total <= size) return null;
  const nums = [...new Set([0, c - 1, c, c + 1, n - 1])].filter((x) => x >= 0 && x < n).sort((a, b) => a - b);
  return (
    <nav className="pg" aria-label="Stránkování"><span>{c * size + 1}–{Math.min(total, (c + 1) * size)} z {total} {word}</span><div>
      <button type="button" disabled={c === 0} onClick={() => onPage(c - 1)} aria-label="Předchozí stránka">‹</button>
      {nums.map((x, i) => <span key={x} style={{ display: "contents" }}>{i > 0 && x - nums[i - 1] > 1 && <span>…</span>}<button type="button" className={x === c ? "on" : ""} aria-current={x === c ? "page" : undefined} onClick={() => onPage(x)}>{x + 1}</button></span>)}
      <button type="button" disabled={c === n - 1} onClick={() => onPage(c + 1)} aria-label="Další stránka">›</button></div></nav>
  );
}

/* ---------- Tabulka: hledání, řazení, stránkování, kontextová nabídka ---------- */
export type Col<T> = { key: string; label: string; val: (r: T) => string | number; show?: (r: T) => React.ReactNode; num?: boolean; noSort?: boolean };
export function DataTable<T>({ cols, rows, id, search, tools, size = 15, sort, onRow, menu, empty = "Nic tu není.", word }: {
  cols: Col<T>[]; rows: T[]; id: (r: T) => string; search?: string; tools?: React.ReactNode; size?: number; sort?: { key: string; desc?: boolean }; onRow?: (r: T) => void; menu?: (r: T) => MenuItem[]; empty?: string; word?: string;
}) {
  const [q, setQ] = useState(""), [s, setS] = useState(sort ?? null), [pg, setPg] = useState(0);
  const list = useMemo(() => {
    const w = norm(q).split(/\s+/).filter(Boolean);
    const l = w.length ? rows.filter((r) => { const t = norm(cols.map((c) => String(c.val(r))).join(" ")); return w.every((x) => t.includes(x)); }) : [...rows];
    const c = s && cols.find((x) => x.key === s.key);
    if (c) l.sort((a, b) => { const x = c.val(a), y = c.val(b), d = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "cs", { numeric: true }); return s.desc ? -d : d; });
    return l;
  }, [rows, cols, q, s]);
  const p = Math.min(pg, Math.max(0, Math.ceil(list.length / size) - 1));
  return (
    <div>
      {(search || tools) && <div className="dt-b">{search && <input type="search" value={q} placeholder={search} aria-label={search} onChange={(e) => { setQ(e.target.value); setPg(0); }} />}{tools}</div>}
      {!list.length ? <div className="empty-employees">{q ? "Hledání nic neodpovídá." : empty}</div> : <div className="dt-w"><table className="dt"><thead><tr>
        {cols.map((c) => <th key={c.key} className={c.num ? "num" : ""} aria-sort={s?.key === c.key ? (s.desc ? "descending" : "ascending") : undefined}>{c.noSort ? <span>{c.label}</span> : <button type="button" onClick={() => setS(s?.key === c.key ? { key: c.key, desc: !s.desc } : { key: c.key, desc: !!c.num })}>{c.label}<i>{s?.key === c.key ? (s.desc ? "▼" : "▲") : "↕"}</i></button>}</th>)}
        {menu && <th className="act"><span aria-label="Akce" /></th>}</tr></thead>
        <tbody>{list.slice(p * size, (p + 1) * size).map((r) => <tr key={id(r)} tabIndex={onRow ? 0 : undefined} onClick={onRow ? () => onRow(r) : undefined} onKeyDown={onRow ? (e) => { if (e.key === "Enter" && e.target === e.currentTarget) onRow(r); } : undefined}>
          {cols.map((c) => <td key={c.key} data-l={c.label} className={c.num ? "num" : ""}><span>{c.show ? c.show(r) : c.val(r)}</span></td>)}{menu && <td className="act"><RowMenu items={menu(r)} /></td>}</tr>)}</tbody></table></div>}
      <Pager total={list.length} page={p} size={size} onPage={setPg} word={word} />
    </div>
  );
}
