# TOG Links Discord Bot

This Python bot creates and manages the same short links as TOG's website through the Supabase `short-links` Edge Function.

## Slash commands
- `/shorten url count` — create between 1 and 20 random links.
- `/links` — show the latest 10 links and click counts.
- `/delete_link code` — remove a link and its Cloudflare Worker.

Commands respond ephemerally and are restricted to IDs in `ALLOWED_USER_IDS`.

## Setup (Windows PowerShell)
1. Install Python 3.10+.
2. Create an application and bot at https://discord.com/developers/applications.
3. Invite it to your server with the `bot` and `applications.commands` scopes.
4. Copy `.env.example` to `.env` and set the values.
5. Generate a private bot API key:
   `py -c "import secrets; print(secrets.token_urlsafe(48))"`
6. Save the exact same key in Supabase Edge Function Secrets as `TOG_LINKS_BOT_API_KEY` and in your local `.env`.
7. Add `CLOUDFLARE_ACCOUNT_ID` to Supabase Edge Function Secrets. Keep `CLOUDFLARE_API_TOKEN` there too; never put Cloudflare credentials in the bot or website.
8. Install and run:
   ```powershell
   py -m pip install -r requirements.txt
   py tog_links_bot.py
   ```

Set `TEST_GUILD_ID` to your Discord server ID for fast command sync while testing. Leave blank to sync globally.

Do not commit `.env` or share the Discord bot token/API key.
