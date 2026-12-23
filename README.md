# Aurelia Ledger — Enterprise Inventory, Orders & GST Invoicing

An enterprise B2B operations suite combining **Inventory Management**, **Customer CRM**, **Orders**, **Print-Ready GST Tax Invoices**, **Google Forms Intake**, and **Live Google Spreadsheet Storage**.

## Live Google Spreadsheet
- **Title:** `Enterprise Orders, Inventory & Invoices DB`
- **ID:** `1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0`
- **URL:** https://docs.google.com/spreadsheets/d/1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0/edit
- **Tabs:** `Inventory`, `Customers`, `Orders`, `Invoices`, `Form_Responses`, `Dashboard_Summary`

## Features
- **Overview Dashboard:** Live KPI cards, SVG Inventory Valuation by Category bar chart, SVG Order Fulfillment Status donut chart, pending Google Form response alerts, and low-stock warnings.
- **Orders:** Search/filter by status & channel (`Direct` vs `Google Form`), inline status updates, and multi-line `+ Create Order` modal that auto-decrements stock and generates a linked GST Tax Invoice.
- **Inventory:** SKU catalog with category & restock filters, margin %, visual stock meters, `+ Add SKU`, and `Edit` modals.
- **Customers:** B2B directory with GSTIN, phone, city, live formula-calculated Total Orders & Lifetime Value, and order history modal.
- **Invoices:** Status tabs (`Paid`, `Partial`, `Sent`, `Overdue`), `Pay` recording, and **print-ready GST Tax Invoice PDF** with itemized lines, discount reconciliation, CGST (9%) + SGST (9%) split, and Indian Rupee amount-in-words.
- **Google Forms Hub:** Built-in intake form, CSV bulk importer, one-click Apps Script copy/download (`SetupFormsAndSync.gs`), and live Form embed support.

## Deploy to Vercel
[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/tamadakrishna/aurelia-ledger-erp)

1. Import this repository in Vercel (`Output Directory`: `public`, auto-configured via `vercel.json`).
2. Click **Deploy**.
3. On Vercel static hosting, the UI runs interactively with your live spreadsheet snapshot persisted in browser `localStorage` and still includes the full `SetupFormsAndSync.gs` download & CSV import tools.

## Run Locally with Live Google Sheets Sync
Requires Node.js 18+ and the authenticated `gsheets` CLI:

```bash
npm install
npm start
# Open http://localhost:3000
```

## Connect a Real Google Form (60-second Apps Script setup)
1. Open your Google Sheet → **Extensions → Apps Script**.
2. Paste `google-apps-script/SetupFormsAndSync.gs` (also downloadable from the app's **Google Forms** tab).
3. Run `setupEnterpriseOrderForm()` and approve permissions.
4. Copy the generated Form URL from **Execution Log** and optionally paste it in **Settings** to embed the live form inside the app.
