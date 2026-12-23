/**
 * Aurelia Enterprise ERP — Google Forms & Live Spreadsheet Automation Script
 * ---------------------------------------------------------------------------
 * Live Spreadsheet ID: 1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0
 *
 * HOW TO SET UP (takes ~60 seconds):
 * 1. Open your Google Sheet -> Extensions -> Apps Script.
 * 2. Delete any placeholder code and paste this entire script.
 * 3. Click Save, select `setupEnterpriseOrderForm` in the function dropdown, and click Run.
 * 4. Authorize permissions when prompted.
 * 5. Check View -> Execution log to copy your brand-new live Google Form URL & Edit URL!
 *
 * Every submission to the Google Form will automatically:
 *   - Write the raw response row to `Form_Responses`
 *   - Look up or create the customer in `Customers`
 *   - Decrement stock in `Inventory`
 *   - Create the GST order in `Orders`
 *   - Generate a linked Tax Invoice in `Invoices`
 */

const SPREADSHEET_ID = '1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0';
const DEFAULT_TAX_RATE = 18; // 18% GST (9% CGST + 9% SGST)

function getSpreadsheet_() {
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

/**
 * One-click setup: Creates the live Google Form, populates the product dropdown
 * directly from your Inventory sheet, links the response destination, and installs
 * the automatic onFormSubmit trigger.
 */
function setupEnterpriseOrderForm() {
  const ss = getSpreadsheet_();
  const invSheet = ss.getSheetByName('Inventory');
  const invRows = invSheet.getDataRange().getValues();
  const productChoices = [];

  for (let i = 1; i < invRows.length; i++) {
    const sku = String(invRows[i][0] || '').trim();
    const name = String(invRows[i][1] || '').trim();
    const stock = Number(invRows[i][5] || 0);
    if (sku && name) {
      productChoices.push(`${sku} - ${name}` + (stock <= 0 ? ' (Backorder)' : ''));
    }
  }

  const form = FormApp.create('Enterprise Order & Customer Intake Form');
  form.setDescription(
    'Submit customer details and product order requests. Orders sync automatically to our inventory, customer directory, and GST invoicing system.'
  );
  form.setConfirmationMessage(
    'Thank you! Your order request has been received and logged for processing and GST invoicing.'
  );
  form.setCollectEmail(false);

  form.addTextItem().setTitle('Customer Full Name').setRequired(true);
  form.addTextItem().setTitle('Company / Organization').setRequired(true);
  form.addTextItem().setTitle('Email Address').setRequired(true);
  form.addTextItem().setTitle('Phone Number').setRequired(true);
  form.addParagraphTextItem().setTitle('Billing Address').setRequired(true);
  form.addTextItem().setTitle('City').setRequired(true);
  form.addTextItem().setTitle('GSTIN (Optional)').setRequired(false);

  const productItem = form.addListItem().setTitle('Product / SKU').setRequired(true);
  productItem.setChoiceValues(productChoices.length ? productChoices : ['INV-1001 - ProBook 14 Business Laptop']);

  form.addTextItem()
    .setTitle('Quantity')
    .setRequired(true)
    .setValidation(
      FormApp.createTextValidation()
        .setHelpText('Enter a positive whole number')
        .requireNumberGreaterThan(0)
        .build()
    );

  form.addListItem()
    .setTitle('Payment Method')
    .setChoiceValues(['NEFT / Bank Transfer', 'UPI / Corporate Card', 'Net-15 Invoice', 'Net-30 Invoice'])
    .setRequired(true);

  form.addParagraphTextItem().setTitle('Order Notes / Delivery Instructions').setRequired(false);

  // Store the Form ID in Script Properties for quick product dropdown refresh
  PropertiesService.getScriptProperties().setProperty('ORDER_FORM_ID', form.getId());

  // Install automatic submit trigger writing straight into Form_Responses + ERP tabs
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach((t) => {
    if (t.getHandlerFunction() === 'handleEnterpriseFormSubmit') {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger('handleEnterpriseFormSubmit')
    .forForm(form)
    .onFormSubmit()
    .create();

  Logger.log('LIVE GOOGLE FORM URL (Share with customers): ' + form.getPublishedUrl());
  Logger.log('EDIT FORM URL: ' + form.getEditUrl());
  Logger.log('FORM ID: ' + form.getId());

  return {
    formId: form.getId(),
    publishedUrl: form.getPublishedUrl(),
    editUrl: form.getEditUrl()
  };
}

/**
 * Call anytime you add new products to Inventory to refresh the Form dropdown.
 */
function refreshProductDropdown() {
  const formId = PropertiesService.getScriptProperties().getProperty('ORDER_FORM_ID');
  if (!formId) throw new Error('Run setupEnterpriseOrderForm() first.');

  const ss = getSpreadsheet_();
  const invRows = ss.getSheetByName('Inventory').getDataRange().getValues();
  const choices = [];
  for (let i = 1; i < invRows.length; i++) {
    if (invRows[i][0] && invRows[i][1]) {
      choices.push(`${invRows[i][0]} - ${invRows[i][1]}`);
    }
  }
  const form = FormApp.openById(formId);
  form.getItems(FormApp.ItemType.LIST).forEach((item) => {
    if (item.getTitle() === 'Product / SKU') {
      item.asListItem().setChoiceValues(choices);
    }
  });
}

/**
 * Trigger handler: Runs automatically whenever a customer submits the Google Form.
 */
function handleEnterpriseFormSubmit(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getSpreadsheet_();
    const responses = e.response.getItemResponses();
    const map = {};
    responses.forEach((r) => {
      map[r.getItem().getTitle()] = String(r.getResponse() || '').trim();
    });

    const now = new Date();
    const todayStr = Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyy-MM-dd');
    const tsStr = Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
    const responseId = 'FRM-' + (9000 + Math.floor(Math.random() * 900) + ss.getSheetByName('Form_Responses').getLastRow());

    const customerName = map['Customer Full Name'] || 'Unknown Customer';
    const company = map['Company / Organization'] || '';
    const email = map['Email Address'] || '';
    const phone = map['Phone Number'] || '';
    const address = map['Billing Address'] || '';
    const city = map['City'] || '';
    const gstin = map['GSTIN (Optional)'] || '';
    const productChoice = map['Product / SKU'] || '';
    const qty = Math.max(1, parseInt(map['Quantity'] || '1', 10));
    const paymentMethod = map['Payment Method'] || 'Net-15 Invoice';
    const notes = map['Order Notes / Delivery Instructions'] || '';

    const respSheet = ss.getSheetByName('Form_Responses');
    respSheet.appendRow([
      tsStr, responseId, customerName, company, email, phone, address, city, gstin,
      productChoice, qty, paymentMethod, notes, 'Pending'
    ]);

    // Auto-sync into Customers, Inventory, Orders & Invoices
    const custSheet = ss.getSheetByName('Customers');
    const custData = custSheet.getDataRange().getValues();
    let customerId = '';
    for (let i = 1; i < custData.length; i++) {
      if (String(custData[i][3]).toLowerCase() === email.toLowerCase() && email) {
        customerId = custData[i][0];
        break;
      }
    }
    if (!customerId) {
      const nextCustRow = custSheet.getLastRow() + 1;
      customerId = 'CUS-' + (200 + nextCustRow);
      custSheet.appendRow([
        customerId, customerName, company, email, phone, gstin, address, city,
        `=COUNTIF(Orders!$C$2:$C$500,A${nextCustRow})`,
        `=SUMIF(Orders!$C$2:$C$500,A${nextCustRow},Orders!$I$2:$I$500)`,
        todayStr
      ]);
    }

    const sku = productChoice.split(' - ')[0].trim();
    const invSheet = ss.getSheetByName('Inventory');
    const invData = invSheet.getDataRange().getValues();
    let unitPrice = 0;
    let productName = productChoice;
    for (let i = 1; i < invData.length; i++) {
      if (String(invData[i][0]).trim().toUpperCase() === sku.toUpperCase()) {
        productName = String(invData[i][1]);
        unitPrice = Number(invData[i][3] || 0);
        const newQty = Math.max(0, Number(invData[i][5] || 0) - qty);
        invSheet.getRange(i + 1, 6).setValue(newQty);
        invSheet.getRange(i + 1, 10).setValue(todayStr);
        break;
      }
    }

    const subtotal = Math.round(unitPrice * qty * 100) / 100;
    const taxAmount = Math.round(subtotal * (DEFAULT_TAX_RATE / 100) * 100) / 100;
    const grandTotal = Math.round((subtotal + taxAmount) * 100) / 100;

    const orderSheet = ss.getSheetByName('Orders');
    const nextOrderRow = orderSheet.getLastRow() + 1;
    const orderId = 'ORD-' + (5000 + nextOrderRow - 1);
    orderSheet.appendRow([
      orderId, todayStr, customerId, customerName, `${sku} x${qty}`,
      subtotal, DEFAULT_TAX_RATE, 0,
      `=ROUND((F${nextOrderRow}-H${nextOrderRow})*(1+G${nextOrderRow}/100),2)`,
      'Pending', 'Pending', 'Google Form', responseId, `${paymentMethod}${notes ? ' — ' + notes : ''}`
    ]);

    const invcSheet = ss.getSheetByName('Invoices');
    const nextInvRow = invcSheet.getLastRow() + 1;
    const invoiceId = 'TAX-2026-' + String(nextInvRow - 1).padStart(3, '0');
    const dueDate = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);
    const dueStr = Utilities.formatDate(dueDate, Session.getScriptTimeZone(), 'yyyy-MM-dd');
    const lineItems = JSON.stringify([{ sku, name: productName, qty, unitPrice }]);

    invcSheet.appendRow([
      invoiceId, todayStr, dueStr, orderId, customerId, customerName, email,
      address + (city ? ', ' + city : ''), gstin, lineItems,
      subtotal, taxAmount, grandTotal, 0,
      `=MAX(0,ROUND(M${nextInvRow}-N${nextInvRow},2))`,
      `=IF(N${nextInvRow}>=M${nextInvRow},"Paid",IF(N${nextInvRow}>0,"Partial",IF(DATEVALUE(C${nextInvRow})<TODAY(),"Overdue","Sent")))`
    ]);

    const lastRespRow = respSheet.getLastRow();
    respSheet.getRange(lastRespRow, 14).setValue(`Synced (${orderId})`);
  } finally {
    lock.releaseLock();
  }
}
