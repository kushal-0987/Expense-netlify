export interface ExpenseEmailData {
  householdName: string;
  expenseTitle: string;
  category: string;
  amountFormatted: string;
  paidByName: string;
  dateFormatted: string;
  timeFormatted?: string | null;
  memberShareFormatted?: string;
  notes?: string;
  appUrl: string;
  supportEmail?: string;
}

export function renderExpenseHtml(data: ExpenseEmailData): { subject: string; html: string; text: string } {
  const subject = `${data.householdName}: ${data.expenseTitle} (${data.amountFormatted})`;
  const dateTime = data.timeFormatted ? `${data.dateFormatted} at ${data.timeFormatted}` : data.dateFormatted;

  const text = [
    `${data.householdName} — Family Expense Tracker`,
    ``,
    `${data.paidByName} added a new expense: ${data.expenseTitle}`,
    `Total Amount: ${data.amountFormatted}`,
    data.memberShareFormatted ? `Your Share: ${data.memberShareFormatted}` : "",
    `Category: ${data.category}`,
    `Date: ${dateTime}`,
    data.notes ? `Notes: ${data.notes}` : "",
    ``,
    `View details: ${data.appUrl}`,
  ].filter(Boolean).join("\n");

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:16px;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;font-size:15px;line-height:1.5;">
  <div style="max-width:520px;margin:0 auto;border:1px solid #e2e8f0;border-radius:12px;padding:24px;">
    <div style="font-size:12px;font-weight:700;color:#0d9488;margin-bottom:4px;">Family Expense Tracker · ${escapeHtml(data.householdName)}</div>
    <h2 style="margin:0 0 12px 0;font-size:18px;font-weight:700;color:#0f172a;">${escapeHtml(data.expenseTitle)}</h2>
    <p style="margin:0 0 16px 0;color:#334155;">
      <strong>${escapeHtml(data.paidByName)}</strong> added a shared expense of <strong>${escapeHtml(data.amountFormatted)}</strong>.
    </p>
    <table cellpadding="0" cellspacing="0" width="100%" style="border-top:1px solid #f1f5f9;border-bottom:1px solid #f1f5f9;margin:16px 0;font-size:14px;">
      ${data.memberShareFormatted ? `<tr><td style="padding:8px 0;color:#64748b;">Your share</td><td style="padding:8px 0;text-align:right;font-weight:700;color:#0d9488;">${escapeHtml(data.memberShareFormatted)}</td></tr>` : ""}
      <tr><td style="padding:8px 0;color:#64748b;">Paid by</td><td style="padding:8px 0;text-align:right;font-weight:600;color:#0f172a;">${escapeHtml(data.paidByName)}</td></tr>
      <tr><td style="padding:8px 0;color:#64748b;">Category</td><td style="padding:8px 0;text-align:right;color:#0f172a;text-transform:capitalize;">${escapeHtml(data.category)}</td></tr>
      <tr><td style="padding:8px 0;color:#64748b;">Date</td><td style="padding:8px 0;text-align:right;color:#0f172a;">${escapeHtml(dateTime)}</td></tr>
      ${data.notes ? `<tr><td style="padding:8px 0;color:#64748b;">Note</td><td style="padding:8px 0;text-align:right;color:#334155;">${escapeHtml(data.notes)}</td></tr>` : ""}
    </table>
    <p style="margin:18px 0 0 0;">
      <a href="${data.appUrl}" style="color:#0d9488;font-weight:600;text-decoration:underline;">Open Family Expense Tracker (${escapeHtml(data.appUrl)})</a>
    </p>
  </div>
</body>
</html>`;

  return { subject, html, text };
}

export interface DueReminderEmailData {
  householdName: string;
  debtorName: string;
  receiverName: string;
  amountFormatted: string;
  receiverEsewa?: string | null;
  notes?: string;
  appUrl: string;
  supportEmail?: string;
}

export function renderDueReminderHtml(data: DueReminderEmailData): { subject: string; html: string; text: string } {
  const subject = `${data.householdName}: Payment Reminder — ${data.amountFormatted} due to ${data.receiverName}`;

  const text = [
    `${data.householdName} — Family Expense Tracker`,
    ``,
    `Hi ${data.debtorName},`,
    `Friendly reminder that you have an outstanding balance of ${data.amountFormatted} owed to ${data.receiverName}.`,
    data.receiverEsewa ? `eSewa Number: ${data.receiverEsewa}` : "",
    data.notes ? `Note: ${data.notes}` : "",
    ``,
    `Open to settle up: ${data.appUrl}`,
  ].filter(Boolean).join("\n");

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:16px;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;font-size:15px;line-height:1.5;">
  <div style="max-width:520px;margin:0 auto;border:1px solid #e2e8f0;border-radius:12px;padding:24px;">
    <div style="font-size:12px;font-weight:700;color:#0d9488;margin-bottom:4px;">Family Expense Tracker · ${escapeHtml(data.householdName)}</div>
    <h2 style="margin:0 0 12px 0;font-size:18px;font-weight:700;color:#0f172a;">Hi ${escapeHtml(data.debtorName)},</h2>
    <p style="margin:0 0 16px 0;color:#334155;">
      You have a balance of <strong>${escapeHtml(data.amountFormatted)}</strong> due to <strong>${escapeHtml(data.receiverName)}</strong> in ${escapeHtml(data.householdName)}.
    </p>
    <table cellpadding="0" cellspacing="0" width="100%" style="border-top:1px solid #f1f5f9;border-bottom:1px solid #f1f5f9;margin:16px 0;font-size:14px;">
      <tr><td style="padding:8px 0;color:#64748b;">Amount due</td><td style="padding:8px 0;text-align:right;font-weight:700;color:#b91c1c;">${escapeHtml(data.amountFormatted)}</td></tr>
      <tr><td style="padding:8px 0;color:#64748b;">Pay to</td><td style="padding:8px 0;text-align:right;font-weight:600;color:#0f172a;">${escapeHtml(data.receiverName)}</td></tr>
      ${data.receiverEsewa ? `<tr><td style="padding:8px 0;color:#64748b;">eSewa number</td><td style="padding:8px 0;text-align:right;font-weight:700;color:#166534;">${escapeHtml(data.receiverEsewa)}</td></tr>` : ""}
      ${data.notes ? `<tr><td style="padding:8px 0;color:#64748b;">Note</td><td style="padding:8px 0;text-align:right;color:#334155;">${escapeHtml(data.notes)}</td></tr>` : ""}
    </table>
    <p style="margin:18px 0 0 0;">
      <a href="${data.appUrl}" style="color:#0d9488;font-weight:600;text-decoration:underline;">View Balance &amp; Settle Up (${escapeHtml(data.appUrl)})</a>
    </p>
  </div>
</body>
</html>`;

  return { subject, html, text };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
