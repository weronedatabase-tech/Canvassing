# Canvassing Project Rules

Extends the global local-first testing, browser review, and production release rules with Canvassing specifics:

## Local Preview, Simulation & Auto-Demo
- **Start local preview + simulated GAS/Drive/Sheets:** `npm run local` (`http://localhost:3000`)
- **Start local preview & auto-open interactive demo:** `npm run local:demo` (`http://localhost:3000/?demo=1`)
- **Local Drive & Sheets web inspector:** `http://localhost:3000/local-drive`
- **Local Simulated Emails inspector:** `http://localhost:3000/local-drive/emails`
- **Reset local Drive, Sheets & email seed data:** `npm run local:reset`
- **Default local admin password:** `admin123` (stored in `local-drive/_state/script-properties.json` under `"Admin Password"`)
- **After every local change:** Launch the local preview server, open the local site in the browser, and auto-run a visual demo of the change (`local-dev/demo-runner.js` / `/?demo=1`). Always wait for explicit user confirmation before updating production.
- **Production GitHub repo:** `weronedatabase-tech/Canvassing` (never push until user approves)
- **Google AI Studio app:** **Canvassing** under `werone.database@gmail.com` (`https://aistudio.google.com/apps?authuser=werone.database@gmail.com`) — pull updates from GitHub and republish after pushing to production.

## Canvassing Production Compatibility Checklist
- **Google Apps Script (`backend/Code.js`, `backend/config.js`, `backend/appsscript.json`)**: Must stay pure GAS V8 (`DriveApp`, `SpreadsheetApp`, `PropertiesService`, `LockService`, `ContentService`, `HtmlService`, `MailApp`, `Utilities`) with `Asia/Singapore` time zone. Never place local-only scripts inside `backend/` because `.github/workflows/deploy-gas.yml` deploys `./backend` directly via `clasp` on pushes to `main`. Keep `APP_ENV = "Prod"` in `backend/config.js` before pushing to production.
- **Google Drive & Google Sheets**: Preserve Drive folder conventions (`Template Canvassing Event`, `Archived_Deleted`, per-event folders with `Products/products.json` and `Vendor Order Submission`), registry sheet (`Stores_Registry` with `Stores` tab), event order sheets (`<EventName> Orders` and `Deleted Orders` tab), column positions/headers, `Asia/Singapore` date formatting, and Script Properties (`Admin Password`).
- **Frontend & Express Proxy (`frontend/`, `server.js`)**: Ensure Express static serving and `/api/gas` / `/api/admin/login` proxy behavior stay compatible with Google AI Studio hosting. Keep `local-drive/` gitignored and never leak local simulator state into production commits.
- **No Native Browser Popups:** Never use `alert()`, `confirm()`, or `prompt()` anywhere in `frontend/` or `local-dev/`; always use the styled application modal helpers in `frontend/js/ui.js` (`customAlert`, `customConfirm`, `customPrompt`).
