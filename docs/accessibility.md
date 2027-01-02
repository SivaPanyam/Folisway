# Accessibility

Folisway targets WCAG 2.2 AA where applicable. Use semantic elements, accessible names, visible focus, operable keyboard interactions, readable contrast, reduced motion, and adjustable typography. Annotations should retain meaning without relying on color. Drawing and drag interactions need accessible descriptions and alternatives where feasible.

## Automated checks

Build the production app with `npm run build`, install the desired Playwright engine with `npx playwright install chromium firefox webkit`, and run `npm run test:e2e`. Set `FOLISWAY_BROWSER` to select Chromium, Firefox, or WebKit. Chromium is the default. Set `FOLISWAY_SCREENSHOT_DIR` to retain captures, or inspect the `browser-screenshots-*` artifacts from the repository’s browser matrix.

The end-to-end harness checks the library, Library settings, conversion review, Document Studio, Theme Studio, Annotation Index, reader, and mobile notebook with axe. It also checks Escape and keyboard focus restoration in the Library settings dialog, reduced-motion behavior with page transitions enabled, and Chromium’s forced-colors notebook. Notebook layout is checked for horizontal document overflow at 360×800, 390×844, 768×1024, 1024×768, 1366×768, 1440×900, and 1920×1080.

The offline check closes the real preview listener before reloading and opening a second tab. It exercises reopening, continued editing, and backup operations in a service-worker-controlled context without a network listener. The browser route rejects attempts by the page to contact other origins during the test.

The update probe serves a second version of the built service worker, applies it from the foreground tab, and verifies that the previous tab can still retrieve an asset from the retained cache. This passed Chromium, Firefox and Windows WebKit. Linux headless WebKit twice timed out waiting for the originating tab to reload, so its CI job runs the offline two-tab storage workflow and accessibility checks without the controlled update branch. Linux WebKit update activation and installed PWA launch remain open.

## Baseline visual audit

Before Milestone 3 design changes, Chromium captured the library, conversion review, Document Studio, Theme Studio, Annotation Index, reader, and notebook. The expanded audit also captured Library settings. Document Studio’s open settings and controls pushed the page itself near the fold on a 1280×720 viewport. On a 390px-wide notebook the actions occupied several rows, and the first page was easier to locate with settings collapsed. The Theme Studio dialog fit on the desktop capture, and the initial color controls appeared as narrow swatches.

## Manual release checks

Automated scans cover the tested states. Verify native screen reader announcements and reading order in NVDA with Firefox and VoiceOver with Safari. Test browser zoom at 200% and 400%, real high-contrast themes, focus when moving between documents, keyboard-operable writing alternatives to drawing, and touch targets on physical devices. Verify installed PWA launches, approval of an application update with multiple tabs open, and offline relaunch after that update separately from cached-tab reopening.
