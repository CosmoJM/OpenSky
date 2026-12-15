# Outlook / Microsoft 365 calendars with adding and editing (advanced)

**Just want to see an Outlook calendar?** You don't need any of this. Publish it as a link (Outlook on the web →
Settings → Calendar → Shared calendars → *Publish a calendar* → *Can view all details* → the **ICS** link) and add it
as a calendar link in phone setup. That takes one minute.

To **add and edit events** in Outlook from the screen, OpenSky signs in to your Microsoft account through Microsoft
Graph. Microsoft asks each app that does this to be registered, so you register "OpenSky" once in your own account —
free, about 5 minutes. It works with personal accounts (Outlook.com, Hotmail, Live) and Microsoft 365 work or school
accounts (if your organization allows it).

## 1. Register OpenSky (on a computer)
1. Open **<https://portal.azure.com>** and sign in with the Microsoft account that has your calendars.
   **Personal account and the portal says "Selected user account does not exist in tenant 'Microsoft Services'"?**
   Microsoft now asks personal accounts to have their own directory first: sign up once at
   **<https://azure.microsoft.com/free>** with the same account (it asks for a phone and a card to check who you are;
   registering an app is free and nothing is charged unless you turn on paid services yourself), then come back here.
2. Search the top bar for **App registrations** → **New registration**:
   - Name: `OpenSky`
   - Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**
   - Redirect URI: leave empty → **Register**.
3. **Authentication** (left menu) → *Advanced settings* → **Allow public client flows: Yes** → *Save*.
   (This is what lets the screen sign in with a code instead of a password.)
4. **API permissions** → *Add a permission* → **Microsoft Graph** → **Delegated permissions** → tick
   **Calendars.ReadWrite** → *Add permissions*. (`User.Read` may already be there; that's fine.)
5. **Overview** → copy the **Application (client) ID** (it looks like `1a2b3c4d-…`).

## 2. Sign in (on your phone)
1. On the screen: **Settings → Set up from your phone**, and open the page on your phone.
2. **Calendars → Add a calendar → Outlook**, paste the Application (client) ID → **Get a sign-in code**.
3. On your phone or any computer open **microsoft.com/devicelogin**, type the code, sign in and accept.
4. The phone page carries on by itself and shows your Outlook calendars. Pick one, give it a name and a color →
   **Add** → **Save** → **Finish**.

Add more Outlook calendars the same way (no new sign-in needed). A calendar you can't change in Outlook (a shared one,
Birthdays…) is shown but can't be edited from the screen.

## What's kept where
- `secrets.json → outlook`: `clientId`, `refreshToken` (and `tenant`) — on the Pi only, never in the screen's page.
  Microsoft gives a new sign-in token each time it's renewed; OpenSky saves it each time.
- `opensky.json → calendar.sources`: `{ "name": "Work", "type": "outlook", "calendarId": "…", "color": "green" }`
  (`"calendarId": "default"` = the account's main calendar; `"readOnly": true` = show only).

## Problems
- **"…sign-in has expired — sign in again"**: Microsoft ended the sign-in (a password change, a long time unused, or
  the access removed at account.microsoft.com → Privacy → Apps and services). Add the calendar again in phone setup
  (Calendars → Add a calendar → Outlook); the old one can be removed.
- **The portal: "Selected user account does not exist in tenant 'Microsoft Services'"**: see step 1.1 (a personal
  account needs its own free directory first).
- **"Turn on Allow public client flows"**: step 1.3.
- **"Microsoft doesn't know that Application ID"**: copy the *Application (client) ID* from the app's Overview (not the
  Object ID or the Directory ID).
- **Work or school account: "Need admin approval"**: your organization doesn't let you allow apps yourself. Ask your
  IT department, or use the published ICS link (read-only).
- **Repeating events** can only be changed in Outlook itself (changing one occurrence from the screen could break
  the series).
