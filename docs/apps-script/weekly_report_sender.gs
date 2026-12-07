/**
 * MM_Weekly_Report_Sender: sends the Monday dashboard email from hola@mezcalomano.com.
 *
 * Set up once, signed in as hola@mezcalomano.com:
 * 1. script.google.com > New project, name it MM_Weekly_Report_Sender, paste this file.
 * 2. Project Settings > Script properties > Add: SHARED_SECRET = a long random string
 *    (the same value goes into Vercel as WEEKLY_EMAIL_TOKEN, Sensitive, Production).
 * 3. Deploy > New deployment > Web app: Execute as "Me (hola@)", Who has access "Anyone".
 *    Authorize when asked. Copy the /exec URL into Vercel as WEEKLY_EMAIL_URL.
 * 4. Move the script file into the Shared Drive 05_WEBSITE folder (the URL stays the same).
 *
 * Code changes later: Deploy > Manage deployments > Edit > New version keeps the same URL.
 * The website sends: { token, to, subject, html, text }. Only mezcalomano.com addresses are allowed, plus any
 * listed in the Script property ALLOWED_EXTRA_TO (comma separated; the Social review email uses it, 2026-12-05).
 */
function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    var secret = PropertiesService.getScriptProperties().getProperty("SHARED_SECRET");
    if (!secret || body.token !== secret) return json_({ ok: false, error: "unauthorized" });

    var to = String(body.to || "hola@mezcalomano.com").trim();
    // Extra recipients outside mezcalomano.com (the Social review email): Script property ALLOWED_EXTRA_TO,
    // comma separated, kept out of the public repo.
    var extra = String(PropertiesService.getScriptProperties().getProperty("ALLOWED_EXTRA_TO") || "")
      .split(",")
      .map(function (s) { return s.trim().toLowerCase(); })
      .filter(function (s) { return s; });
    if (!/@mezcalomano\.com$/i.test(to) && extra.indexOf(to.toLowerCase()) === -1) {
      return json_({ ok: false, error: "recipient not allowed" });
    }
    if (!body.subject || !body.html) return json_({ ok: false, error: "missing subject or html" });

    GmailApp.sendEmail(to, String(body.subject).slice(0, 200), String(body.text || ""), {
      htmlBody: String(body.html),
      name: "Mezcalómano Dashboard",
    });
    if (/@mezcalomano\.com$/i.test(to)) toInbox_(String(body.subject).slice(0, 200));
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

/**
 * Gmail files a message sent from hola@ to hola@ under Sent only, so it never shows in the inbox
 * (found 2026-12-07: the Monday and Press Watch emails were arriving but looked silent).
 * Moves the thread just sent into the inbox, unread. Best effort: a miss never fails the send.
 */
function toInbox_(subject) {
  try {
    Utilities.sleep(3000);
    var q = 'in:sent newer_than:1d subject:"' + subject.replace(/"/g, "") + '"';
    var threads = GmailApp.search(q, 0, 1);
    if (threads.length) {
      threads[0].moveToInbox();
      threads[0].markUnread();
    }
  } catch (err) {
    console.log("toInbox_: " + err);
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
