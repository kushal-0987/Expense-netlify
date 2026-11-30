import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { formatMoney } from "@/lib/finance/money";
import { renderExpenseHtml, renderDueReminderHtml } from "./email-templates";

const DEFAULT_APP_URL = "https://expense-netlify.vercel.app";

function getBaseAppUrl() {
  return (
    process.env["APP_URL"] ||
    process.env["VITE_APP_URL"] ||
    DEFAULT_APP_URL
  ).replace(/\/$/, "");
}

export interface EmailRecipientResult {
  email: string;
  name: string;
  status: "accepted" | "failed" | "pending";
  emailId?: string;
  error?: string;
}

export interface NotificationDeliveryReport {
  success: boolean;
  totalRecipients: number;
  acceptedCount: number;
  failedCount: number;
  pendingCount: number;
  inAppDeliveredCount: number;
  accepted: EmailRecipientResult[];
  failed: EmailRecipientResult[];
  providerConfigured: boolean;
  summaryMessage: string;
}

/**
 * Dispatches expense notification across channels:
 * 1. In-app notification to all linked members
 * 2. Real transactional email via Resend to all members with valid emails
 */
export const notifyExpense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: {
      expenseId: string;
      groupId: string;
      sendEmail?: boolean;
      appUrl?: string;
    }) => {
      if (!/^[0-9a-f-]{36}$/i.test(d.groupId)) throw new Error("Invalid household ID");
      if (!/^[0-9a-f-]{36}$/i.test(d.expenseId)) throw new Error("Invalid expense ID");
      return {
        expenseId: d.expenseId,
        groupId: d.groupId,
        sendEmail: d.sendEmail !== false,
        appUrl: d.appUrl,
      };
    }
  )
  .handler(async ({ data }): Promise<NotificationDeliveryReport> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { sendTrackedEmail, isAnyEmailProviderConfigured } = await import("./email-service.server");

    // 1. Fetch household
    const { data: group, error: groupErr } = await supabaseAdmin
      .from("groups")
      .select("id, name, currency")
      .eq("id", data.groupId)
      .single();
    if (groupErr || !group) throw new Error("Household not found");

    // 2. Fetch expense details
    const { data: expense, error: expErr } = await supabaseAdmin
      .from("expenses")
      .select(`
        id,
        title,
        amount_minor,
        category,
        expense_date,
        expense_time,
        paid_by,
        notes,
        description,
        participants:expense_participants(member_id, share_minor, percentage_bps)
      `)
      .eq("id", data.expenseId)
      .eq("group_id", data.groupId)
      .single();

    if (expErr || !expense) throw new Error("Expense not found");

    // 3. Fetch active household members
    const { data: members, error: memErr } = await supabaseAdmin
      .from("group_members")
      .select("id, user_id, name, email, role, status")
      .eq("group_id", data.groupId)
      .eq("status", "active");

    if (memErr || !members) throw new Error("Failed to load household members");

    const payer = members.find((m) => m.id === expense.paid_by);
    const payerName = payer?.name ?? "A member";
    const amountFormatted = formatMoney(expense.amount_minor, group.currency);
    const appUrl = (data.appUrl || getBaseAppUrl()) + "/expenses";

    let inAppCount = 0;
    const acceptedList: EmailRecipientResult[] = [];
    const failedList: EmailRecipientResult[] = [];
    const resendConfigured = isAnyEmailProviderConfigured();

    // 4. In-App Notification Channel: Always deliver to linked user accounts
    for (const member of members) {
      if (member.user_id) {
        try {
          const participant = (expense.participants as { member_id: string; share_minor: number }[] | null)?.find(
            (p) => p.member_id === member.id
          );
          const isPayer = member.id === expense.paid_by;
          const shareText = participant
            ? formatMoney(participant.share_minor, group.currency)
            : isPayer
              ? "You paid total"
              : undefined;

          await supabaseAdmin.from("notifications").insert({
            user_id: member.user_id,
            group_id: data.groupId,
            type: "expense_added",
            title: `New expense: ${expense.title}`,
            body: `${payerName} paid ${amountFormatted}${shareText ? ` · Share: ${shareText}` : ""}`,
            link: "/expenses",
          });
          inAppCount++;
        } catch (e) {
          console.warn(`Could not create in-app notification for ${member.name}:`, e);
        }
      }
    }

    // 5. Email Notification Channel: Send via Resend if enabled
    const emailEligibleMembers = members.filter((m) => !!m.email && m.email.trim().length > 0);

    if (data.sendEmail) {
      for (const member of emailEligibleMembers) {
        const participant = (expense.participants as { member_id: string; share_minor: number }[] | null)?.find(
          (p) => p.member_id === member.id
        );
        const isPayer = member.id === expense.paid_by;
        const shareFormatted = participant
          ? formatMoney(participant.share_minor, group.currency)
          : isPayer
            ? "You paid the total"
            : undefined;

        const { subject, html, text } = renderExpenseHtml({
          householdName: group.name,
          expenseTitle: expense.title,
          category: expense.category,
          amountFormatted,
          paidByName: payerName,
          dateFormatted: expense.expense_date,
          timeFormatted: expense.expense_time?.slice(0, 5),
          memberShareFormatted: shareFormatted,
          notes: expense.notes || expense.description || undefined,
          appUrl,
        });

        const idempotencyKey = `expense-${expense.id}-${member.id}`;

        const result = await sendTrackedEmail({
          groupId: data.groupId,
          recipientEmail: member.email!,
          recipientName: member.name,
          recipientMemberId: member.id,
          subject,
          html,
          text,
          notificationType: "expense_added",
          idempotencyKey,
          metadata: {
            expenseId: expense.id,
            amountMinor: expense.amount_minor,
            category: expense.category,
          },
        });

        if (result.success) {
          acceptedList.push({
            email: member.email!,
            name: member.name,
            status: "accepted",
            emailId: result.resendEmailId,
          });
        } else {
          failedList.push({
            email: member.email!,
            name: member.name,
            status: "failed",
            error: result.error || "Email delivery failed",
          });
        }
      }
    }

    const totalEmails = emailEligibleMembers.length;
    const acceptedCount = acceptedList.length;
    const failedCount = failedList.length;

    let summaryMessage = "";
    if (!resendConfigured) {
      summaryMessage = `In-app alert sent to ${inAppCount} member(s). Real emails were NOT sent because RESEND_API_KEY is not configured in Vercel.`;
    } else if (acceptedCount === totalEmails && totalEmails > 0) {
      summaryMessage = `Successfully delivered email notifications to ${acceptedCount} recipient(s).`;
    } else if (acceptedCount > 0 && failedCount > 0) {
      summaryMessage = `Sent ${acceptedCount} email(s) successfully, but ${failedCount} recipient(s) failed.`;
    } else if (failedCount > 0) {
      summaryMessage = `Email sending failed for all ${failedCount} recipient(s). Check your Resend configuration.`;
    } else {
      summaryMessage = `In-app alerts sent. No members have an email address configured.`;
    }

    return {
      success: acceptedCount > 0 || (failedCount === 0 && inAppCount > 0),
      totalRecipients: totalEmails,
      acceptedCount,
      failedCount,
      pendingCount: 0,
      inAppDeliveredCount: inAppCount,
      accepted: acceptedList,
      failed: failedList,
      providerConfigured: resendConfigured,
      summaryMessage,
    };
  });

/**
 * Dispatches due reminder notification to a debtor:
 * 1. In-app notification
 * 2. Real email via Resend
 */
export const notifyDue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: {
      groupId: string;
      debtorMemberId: string;
      receiverMemberId: string;
      amountMinor: number;
      notes?: string;
      appUrl?: string;
    }) => {
      if (!/^[0-9a-f-]{36}$/i.test(d.groupId)) throw new Error("Invalid household ID");
      if (!/^[0-9a-f-]{36}$/i.test(d.debtorMemberId)) throw new Error("Invalid debtor ID");
      if (!/^[0-9a-f-]{36}$/i.test(d.receiverMemberId)) throw new Error("Invalid receiver ID");
      if (d.amountMinor <= 0) throw new Error("Amount must be greater than zero");
      return d;
    }
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { sendTrackedEmail, isAnyEmailProviderConfigured } = await import("./email-service.server");

    // 1. Fetch group
    const { data: group, error: groupErr } = await supabaseAdmin
      .from("groups")
      .select("id, name, currency")
      .eq("id", data.groupId)
      .single();
    if (groupErr || !group) throw new Error("Household not found");

    // 2. Fetch debtor and receiver
    const { data: members, error: memErr } = await supabaseAdmin
      .from("group_members")
      .select("id, user_id, name, email, role, esewa_phone")
      .eq("group_id", data.groupId)
      .in("id", [data.debtorMemberId, data.receiverMemberId]);

    if (memErr || !members) throw new Error("Failed to load members");

    const debtor = members.find((m) => m.id === data.debtorMemberId);
    const receiver = members.find((m) => m.id === data.receiverMemberId);

    if (!debtor) throw new Error("Debtor member not found");
    if (!receiver) throw new Error("Receiver member not found");

    const debtorEmail = debtor.email?.trim().toLowerCase();
    if (!debtorEmail || !debtorEmail.includes("@")) {
      throw new Error(`${debtor.name} does not have a valid email configured`);
    }

    const amountFormatted = formatMoney(data.amountMinor, group.currency);
    const appUrl = (data.appUrl || getBaseAppUrl()) + "/balances";

    // 3. In-App notification
    let inAppDelivered = false;
    if (debtor.user_id) {
      try {
        await supabaseAdmin.from("notifications").insert({
          user_id: debtor.user_id,
          group_id: data.groupId,
          type: "due_reminder",
          title: `Payment reminder: ${amountFormatted} due to ${receiver.name}`,
          body: `In ${group.name}. ${receiver.esewa_phone ? `Pay via eSewa: ${receiver.esewa_phone}` : "Please settle up soon."}`,
          link: "/balances",
        });
        inAppDelivered = true;
      } catch (e) {
        console.warn("Could not insert in-app due reminder:", e);
      }
    }

    // 4. Email notification via Resend
    const { subject, html, text } = renderDueReminderHtml({
      householdName: group.name,
      debtorName: debtor.name,
      receiverName: receiver.name,
      amountFormatted,
      receiverEsewa: receiver.esewa_phone,
      notes: data.notes,
      appUrl,
    });

    const idempotencyKey = `due-${data.groupId}-${debtor.id}-${receiver.id}-${data.amountMinor}`;

    const emailResult = await sendTrackedEmail({
      groupId: data.groupId,
      recipientEmail: debtorEmail,
      recipientName: debtor.name,
      recipientMemberId: debtor.id,
      subject,
      html,
      text,
      notificationType: "due_reminder",
      idempotencyKey,
      metadata: {
        debtorMemberId: debtor.id,
        receiverMemberId: receiver.id,
        amountMinor: data.amountMinor,
      },
    });

    const resendConfigured = isAnyEmailProviderConfigured();

    return {
      success: emailResult.success,
      status: emailResult.status,
      debtorName: debtor.name,
      debtorEmail,
      amountFormatted,
      resendEmailId: emailResult.resendEmailId,
      error: emailResult.error,
      inAppDelivered,
      providerConfigured: resendConfigured,
      message: emailResult.success
        ? `Payment reminder sent to ${debtor.name} (${debtorEmail}) via Resend!`
        : !resendConfigured
          ? `In-app notification saved, but email could NOT be sent because RESEND_API_KEY is missing in Vercel.`
          : `Failed to deliver email to ${debtor.name}: ${emailResult.error || "Unknown error"}`,
    };
  });

/**
 * Bulk reminder dispatch for all outstanding household dues.
 */
export const notifyAllDues = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: {
      groupId: string;
      dues: { debtorMemberId: string; receiverMemberId: string; amountMinor: number }[];
      appUrl?: string;
    }) => {
      if (!/^[0-9a-f-]{36}$/i.test(d.groupId)) throw new Error("Invalid household ID");
      if (!Array.isArray(d.dues) || d.dues.length === 0) throw new Error("No dues provided");
      return d;
    }
  )
  .handler(async ({ data }): Promise<NotificationDeliveryReport> => {
    const { isAnyEmailProviderConfigured } = await import("./email-service.server");
    const acceptedList: EmailRecipientResult[] = [];
    const failedList: EmailRecipientResult[] = [];
    let inAppCount = 0;

    for (const due of data.dues) {
      try {
        const res = await notifyDue({
          data: {
            groupId: data.groupId,
            debtorMemberId: due.debtorMemberId,
            receiverMemberId: due.receiverMemberId,
            amountMinor: due.amountMinor,
            appUrl: data.appUrl,
          },
        });

        if (res.inAppDelivered) inAppCount++;

        if (res.success) {
          acceptedList.push({
            email: res.debtorEmail,
            name: res.debtorName,
            status: "accepted",
            emailId: res.resendEmailId,
          });
        } else {
          failedList.push({
            email: res.debtorEmail,
            name: res.debtorName,
            status: "failed",
            error: res.error || "Failed to deliver email",
          });
        }
      } catch (err) {
        failedList.push({
          email: "Unknown",
          name: "Debtor",
          status: "failed",
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const resendConfigured = isAnyEmailProviderConfigured();
    const total = data.dues.length;
    const acceptedCount = acceptedList.length;
    const failedCount = failedList.length;

    let summaryMessage = "";
    if (!resendConfigured) {
      summaryMessage = `In-app alerts sent. Direct emails could NOT be sent because RESEND_API_KEY is not configured in Vercel.`;
    } else if (acceptedCount === total) {
      summaryMessage = `Sent email reminders to all ${acceptedCount} debtor(s) successfully!`;
    } else if (acceptedCount > 0) {
      summaryMessage = `Delivered ${acceptedCount} reminder(s); ${failedCount} failed.`;
    } else {
      summaryMessage = `Failed to send reminders to ${failedCount} debtor(s). Check Resend settings.`;
    }

    return {
      success: acceptedCount > 0,
      totalRecipients: total,
      acceptedCount,
      failedCount,
      pendingCount: 0,
      inAppDeliveredCount: inAppCount,
      accepted: acceptedList,
      failed: failedList,
      providerConfigured: resendConfigured,
      summaryMessage,
    };
  });

/**
 * Fetches recent email delivery audit logs for household administrators.
 */
export const getEmailDeliveryLogs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { groupId: string; limit?: number }) => {
    if (!/^[0-9a-f-]{36}$/i.test(d.groupId)) throw new Error("Invalid household ID");
    return { groupId: d.groupId, limit: Math.min(d.limit || 50, 100) };
  })
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    try {
      const { data: logs, error } = await supabaseAdmin
        .from("email_logs")
        .select("*")
        .eq("group_id", data.groupId)
        .order("created_at", { ascending: false })
        .limit(data.limit);

      if (error) {
        console.warn("[EmailLogs] Query error (run supabase/email_logs.sql if missing):", error.message);
        return {
          logs: [],
          stats: { total: 0, accepted: 0, delivered: 0, bounced: 0, failed: 0, pending: 0 },
          tableMissing: true,
        };
      }

      const list = logs || [];
      const stats = {
        total: list.length,
        accepted: list.filter((l) => l.status === "accepted").length,
        delivered: list.filter((l) => l.status === "delivered").length,
        bounced: list.filter((l) => l.status === "bounced").length,
        failed: list.filter((l) => l.status === "failed").length,
        pending: list.filter((l) => l.status === "pending").length,
      };

      return {
        logs: list,
        stats,
        tableMissing: false,
      };
    } catch (err) {
      console.warn("[EmailLogs] Error fetching logs:", err);
      return {
        logs: [],
        stats: { total: 0, accepted: 0, delivered: 0, bounced: 0, failed: 0, pending: 0 },
        tableMissing: true,
      };
    }
  });

/**
 * Non-blocking enqueue for expense notifications.
 * Only writes in-app notifications and persistent `pending` email jobs to the DB.
 * Never calls external email APIs directly, so expense saves finish immediately.
 */
export const enqueueExpenseNotifications = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: {
      expenseId: string;
      groupId: string;
      sendEmail?: boolean;
      appUrl?: string;
    }) => {
      if (!/^[0-9a-f-]{36}$/i.test(d.groupId)) throw new Error("Invalid household ID");
      if (!/^[0-9a-f-]{36}$/i.test(d.expenseId)) throw new Error("Invalid expense ID");
      return {
        expenseId: d.expenseId,
        groupId: d.groupId,
        sendEmail: d.sendEmail !== false,
        appUrl: d.appUrl,
      };
    }
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { enqueueEmailJob } = await import("./email-service.server");

    try {
      const { data: group } = await supabaseAdmin
        .from("groups")
        .select("id, name, currency")
        .eq("id", data.groupId)
        .single();
      if (!group) return { queuedCount: 0, inAppCount: 0 };

      const { data: expense } = await supabaseAdmin
        .from("expenses")
        .select(`
          id, title, amount_minor, category, expense_date, expense_time, paid_by, notes, description,
          participants:expense_participants(member_id, share_minor)
        `)
        .eq("id", data.expenseId)
        .eq("group_id", data.groupId)
        .single();
      if (!expense) return { queuedCount: 0, inAppCount: 0 };

      const { data: members } = await supabaseAdmin
        .from("group_members")
        .select("id, user_id, name, email, status")
        .eq("group_id", data.groupId)
        .eq("status", "active");
      if (!members) return { queuedCount: 0, inAppCount: 0 };

      const payerName = members.find((m) => m.id === expense.paid_by)?.name ?? "A member";
      const amountFormatted = formatMoney(expense.amount_minor, group.currency);
      const appUrl = (data.appUrl || getBaseAppUrl()) + "/expenses";

      let inAppCount = 0;
      let queuedCount = 0;

      for (const member of members) {
        const participant = (expense.participants as { member_id: string; share_minor: number }[] | null)?.find(
          (p) => p.member_id === member.id
        );
        const isPayer = member.id === expense.paid_by;
        const shareFormatted = participant
          ? formatMoney(participant.share_minor, group.currency)
          : isPayer
            ? "You paid the total"
            : undefined;

        if (member.user_id) {
          try {
            await supabaseAdmin.from("notifications").insert({
              user_id: member.user_id,
              group_id: data.groupId,
              type: "expense_added",
              title: `New expense: ${expense.title}`,
              body: `${payerName} paid ${amountFormatted}${shareFormatted ? ` · Share: ${shareFormatted}` : ""}`,
              link: "/expenses",
            });
            inAppCount++;
          } catch {
            // non-fatal
          }
        }

        if (data.sendEmail && member.email && member.email.trim().length > 0) {
          const { subject, html, text } = renderExpenseHtml({
            householdName: group.name,
            expenseTitle: expense.title,
            category: expense.category,
            amountFormatted,
            paidByName: payerName,
            dateFormatted: expense.expense_date,
            timeFormatted: expense.expense_time?.slice(0, 5),
            memberShareFormatted: shareFormatted,
            notes: expense.notes || expense.description || undefined,
            appUrl,
          });

          const qRes = await enqueueEmailJob({
            groupId: data.groupId,
            recipientEmail: member.email,
            recipientName: member.name,
            recipientMemberId: member.id,
            subject,
            html,
            text,
            notificationType: "expense_added",
            idempotencyKey: `expense-${expense.id}-${member.id}`,
            metadata: { expenseId: expense.id, amountMinor: expense.amount_minor },
          });

          if (qRes.enqueued) queuedCount++;
        }
      }

      return { queuedCount, inAppCount };
    } catch (err) {
      console.warn("[EnqueueExpenseNotifications] Non-fatal error:", err);
      return { queuedCount: 0, inAppCount: 0 };
    }
  });

/**
 * Allows administrators to retry sending a previously failed email log without duplicating rows.
 */
export const retryEmailLog = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { logId: string; groupId: string }) => {
    if (!/^[0-9a-f-]{36}$/i.test(d.groupId)) throw new Error("Invalid household ID");
    if (!/^[0-9a-f-]{36}$/i.test(d.logId)) throw new Error("Invalid log ID");
    return d;
  })
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { attemptProviderDelivery, updateEmailLog } = await import("./email-service.server");

    const { data: log, error } = await supabaseAdmin
      .from("email_logs")
      .select("*")
      .eq("id", data.logId)
      .eq("group_id", data.groupId)
      .single();

    if (error || !log) throw new Error("Email log record not found");

    const delivery = await attemptProviderDelivery({
      to: log.recipient_email,
      subject: log.subject,
      html: log.html_body || `<p>${log.subject}</p>`,
      text: log.text_body,
      idempotencyKey: log.idempotency_key ? `${log.idempotency_key}-retry-${(log.retry_count ?? 0) + 1}` : undefined,
    });

    const nextRetryCount = (log.retry_count ?? 0) + 1;

    if (delivery.success) {
      const finalStatus = delivery.provider === "gmail_smtp" ? "delivered" : "accepted";
      await updateEmailLog(log.id, {
        status: finalStatus,
        provider: delivery.provider,
        resendEmailId: delivery.emailId || null,
        errorMessage: null,
        sentAt: new Date().toISOString(),
        nextRetryAt: null,
        retryCount: nextRetryCount,
        ...(finalStatus === "delivered" ? { deliveredAt: new Date().toISOString() } : {}),
      });
      return {
        success: true,
        status: finalStatus,
        message: `Email successfully resent via ${delivery.provider === "gmail_smtp" ? "Gmail SMTP" : "Resend"}!`,
      };
    }

    await updateEmailLog(log.id, {
      status: "failed",
      errorMessage: delivery.error || "Retry failed.",
      retryCount: nextRetryCount,
      nextRetryAt: null,
    });

    return {
      success: false,
      status: "failed",
      error: delivery.error,
      message: `Retry failed: ${delivery.error}`,
    };
  });

/**
 * Reminds the receiver (and admins) about a pending settlement waiting for confirmation.
 */
export const notifyPendingSettlement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { groupId: string; settlementId: string; appUrl?: string }) => {
    if (!/^[0-9a-f-]{36}$/i.test(d.groupId)) throw new Error("Invalid household ID");
    if (!/^[0-9a-f-]{36}$/i.test(d.settlementId)) throw new Error("Invalid settlement ID");
    return d;
  })
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { sendTrackedEmail, isAnyEmailProviderConfigured } = await import("./email-service.server");

    const { data: group, error: groupErr } = await supabaseAdmin
      .from("groups")
      .select("id, name, currency")
      .eq("id", data.groupId)
      .single();
    if (groupErr || !group) throw new Error("Household not found");

    const { data: settlement, error: setErr } = await supabaseAdmin
      .from("settlements")
      .select("*")
      .eq("id", data.settlementId)
      .eq("group_id", data.groupId)
      .single();
    if (setErr || !settlement) throw new Error("Settlement not found");
    if (settlement.status !== "pending") throw new Error("This settlement is already completed");

    const { data: members } = await supabaseAdmin
      .from("group_members")
      .select("id, user_id, name, email, role, status")
      .eq("group_id", data.groupId)
      .eq("status", "active");
    if (!members) throw new Error("Failed to load household members");

    const payer = members.find((m) => m.id === settlement.payer_member_id);
    const receiver = members.find((m) => m.id === settlement.receiver_member_id);
    const payerName = payer?.name ?? "A member";
    const receiverName = receiver?.name ?? "a member";
    const amountFormatted = formatMoney(settlement.amount_minor, group.currency);
    const appUrl = (data.appUrl || getBaseAppUrl()) + "/settlements";

    // Notify receiver and any active admins with email
    const targets = members.filter(
      (m) => m.id === settlement.receiver_member_id || m.role === "admin",
    );

    let inAppCount = 0;
    const acceptedEmails: string[] = [];
    const failedEmails: string[] = [];
    const seenEmails = new Set<string>();

    for (const target of targets) {
      if (target.user_id) {
        try {
          await supabaseAdmin.from("notifications").insert({
            user_id: target.user_id,
            group_id: data.groupId,
            type: "settlement_pending",
            title: `Confirm payment: ${amountFormatted} from ${payerName}`,
            body: `${payerName} recorded a settlement to ${receiverName} in ${group.name}. Tap to review and confirm.`,
            link: "/settlements",
          });
          inAppCount++;
        } catch {
          // non-fatal
        }
      }

      const email = target.email?.trim().toLowerCase();
      if (email && email.includes("@") && !seenEmails.has(email)) {
        seenEmails.add(email);
        const subject = `${group.name}: Confirm pending settlement of ${amountFormatted} from ${payerName}`;
        const text = [
          `${group.name} — Family Expense Tracker`,
          ``,
          `Hi ${target.name},`,
          `${payerName} recorded a payment of ${amountFormatted} to ${receiverName} on ${settlement.settlement_date}.`,
          `It is currently pending confirmation.`,
          settlement.notes ? `Note: ${settlement.notes}` : "",
          ``,
          `Review and confirm: ${appUrl}`,
        ].filter(Boolean).join("\n");

        const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:16px;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;font-size:15px;line-height:1.5;">
  <div style="max-width:520px;margin:0 auto;border:1px solid #e2e8f0;border-radius:12px;padding:24px;">
    <div style="font-size:12px;font-weight:700;color:#0d9488;margin-bottom:4px;">Family Expense Tracker · ${group.name}</div>
    <h2 style="margin:0 0 12px 0;font-size:18px;font-weight:700;color:#0f172a;">Pending Settlement Confirmation</h2>
    <p style="margin:0 0 16px 0;color:#334155;">
      Hi <strong>${target.name}</strong>, <strong>${payerName}</strong> recorded a payment of <strong>${amountFormatted}</strong> to <strong>${receiverName}</strong> (${settlement.settlement_date}).
    </p>
    ${settlement.notes ? `<p style="margin:0 0 16px 0;color:#475569;font-size:14px;">Note: ${settlement.notes}</p>` : ""}
    <p style="margin:18px 0 0 0;">
      <a href="${appUrl}" style="color:#0d9488;font-weight:600;text-decoration:underline;">Open Settlements to Confirm (${appUrl})</a>
    </p>
  </div>
</body>
</html>`;

        const res = await sendTrackedEmail({
          groupId: data.groupId,
          recipientEmail: email,
          recipientName: target.name,
          recipientMemberId: target.id,
          subject,
          html,
          text,
          notificationType: "due_reminder",
          idempotencyKey: `settlement-pending-${settlement.id}-${target.id}`,
          metadata: { settlementId: settlement.id, amountMinor: settlement.amount_minor },
        });
        if (res.success) acceptedEmails.push(email);
        else failedEmails.push(email);
      }
    }

    const providerConfigured = isAnyEmailProviderConfigured();
    return {
      success: acceptedEmails.length > 0 || (failedEmails.length === 0 && inAppCount > 0),
      acceptedCount: acceptedEmails.length,
      failedCount: failedEmails.length,
      inAppCount,
      providerConfigured,
      message:
        acceptedEmails.length > 0
          ? `Settlement reminder sent to ${acceptedEmails.join(", ")}!`
          : !providerConfigured
            ? `In-app alert sent. Configure an email provider in Vercel to also send Gmail alerts.`
            : `In-app alert sent (${failedEmails.length} email delivery failed).`,
    };
  });
