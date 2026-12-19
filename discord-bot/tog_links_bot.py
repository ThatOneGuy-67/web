"""TOG Links Discord bot: shared link creation/list/delete for TOG's website."""
from __future__ import annotations

import logging
import os
from typing import Any

import aiohttp
import discord
from discord import app_commands
from discord.ext import commands
from dotenv import load_dotenv

load_dotenv()

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
log = logging.getLogger("tog-links")

DISCORD_TOKEN = os.getenv("DISCORD_BOT_TOKEN", "").strip()
SUPABASE_FUNCTION_URL = os.getenv("SUPABASE_FUNCTION_URL", "").strip().rstrip("/")
BOT_API_KEY = os.getenv("TOG_LINKS_BOT_API_KEY", "").strip()
ALLOWED_USER_IDS = {
    int(value.strip())
    for value in os.getenv("ALLOWED_USER_IDS", "").split(",")
    if value.strip().isdigit()
}
TEST_GUILD_ID = os.getenv("TEST_GUILD_ID", "").strip()

if not DISCORD_TOKEN:
    raise SystemExit("Missing DISCORD_BOT_TOKEN in .env.")
if not SUPABASE_FUNCTION_URL:
    raise SystemExit("Missing SUPABASE_FUNCTION_URL in .env.")
if not BOT_API_KEY:
    raise SystemExit("Missing TOG_LINKS_BOT_API_KEY in .env.")
if not ALLOWED_USER_IDS:
    raise SystemExit("Set ALLOWED_USER_IDS to your Discord user ID. Bot is locked by default.")


class TOGLinksBot(commands.Bot):
    def __init__(self) -> None:
        super().__init__(command_prefix="!", intents=discord.Intents.none())
        self.http_session: aiohttp.ClientSession | None = None

    async def setup_hook(self) -> None:
        self.http_session = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=25))
        if TEST_GUILD_ID.isdigit():
            guild = discord.Object(id=int(TEST_GUILD_ID))
            self.tree.copy_global_to(guild=guild)
            synced = await self.tree.sync(guild=guild)
            log.info("Synced %s commands to test guild %s", len(synced), TEST_GUILD_ID)
        else:
            synced = await self.tree.sync()
            log.info("Synced %s global commands", len(synced))

    async def close(self) -> None:
        if self.http_session and not self.http_session.closed:
            await self.http_session.close()
        await super().close()

    async def api(self, action: str, **payload: Any) -> dict[str, Any]:
        if self.http_session is None:
            raise RuntimeError("Bot HTTP session is not ready.")
        headers = {
            "Content-Type": "application/json",
            "x-tog-links-bot-key": BOT_API_KEY,
        }
        async with self.http_session.post(
            SUPABASE_FUNCTION_URL,
            json={"action": action, **payload},
            headers=headers,
        ) as response:
            try:
                data = await response.json(content_type=None)
            except (aiohttp.ContentTypeError, ValueError):
                data = {"error": f"Link service returned HTTP {response.status}."}
            if response.status >= 400:
                raise RuntimeError(str(data.get("error", f"Link service error ({response.status}).")))
            if not isinstance(data, dict):
                raise RuntimeError("Unexpected response from the link service.")
            return data


bot = TOGLinksBot()


def is_allowed(interaction: discord.Interaction) -> bool:
    return interaction.user.id in ALLOWED_USER_IDS


async def deny(interaction: discord.Interaction) -> None:
    message = "You are not allowlisted to use TOG Links."
    if interaction.response.is_done():
        await interaction.followup.send(message, ephemeral=True)
    else:
        await interaction.response.send_message(message, ephemeral=True)


@bot.event
async def on_ready() -> None:
    log.info("TOG Links online as %s (%s)", bot.user, bot.user.id if bot.user else "unknown")


@bot.tree.command(name="shorten", description="Create a TOG embedded link for a site you have permission to embed")
@app_commands.describe(
    url="Full http:// or https:// website URL",
    permission_confirmed="Confirm you own or have permission to embed this site",
    count="How many links to create (1–20)",
)
async def shorten(
    interaction: discord.Interaction,
    url: str,
    permission_confirmed: bool,
    count: app_commands.Range[int, 1, 20] = 1,
) -> None:
    if not is_allowed(interaction):
        await deny(interaction)
        return
    if not permission_confirmed:
        await interaction.response.send_message(
            "TOG Links can only embed websites you own or have permission to embed.",
            ephemeral=True,
        )
        return
    await interaction.response.defer(thinking=True, ephemeral=True)
    try:
        result = await bot.api("bot_create", destinationUrl=url, count=count, permissionConfirmed=True)
        items = result.get("links", [])
        if not items:
            raise RuntimeError("The service did not return any links.")
        urls = [str(item.get("short_url") or "(URL missing)") for item in items]
        await interaction.followup.send(
            "**TOG link created**" + ("s" if len(urls) != 1 else "") + ":\n" + "\n".join(urls),
            ephemeral=True,
        )
    except Exception as exc:
        log.warning("Create failed: %s", exc)
        await interaction.followup.send(f"Could not create the link: {exc}", ephemeral=True)


@bot.tree.command(name="links", description="Show the latest TOG short links")
async def links(interaction: discord.Interaction) -> None:
    if not is_allowed(interaction):
        await deny(interaction)
        return
    await interaction.response.defer(thinking=True, ephemeral=True)
    try:
        result = await bot.api("bot_list")
        items = result.get("links", [])
        if not items:
            await interaction.followup.send("No TOG links have been created yet.", ephemeral=True)
            return
        rows = []
        for item in items[:10]:
            url = item.get("short_url") or f"Legacy link ({item.get('code', 'unknown')})"
            clicks = int(item.get("click_count") or 0)
            rows.append(f"• {url} — **{clicks:,}** clicks")
        await interaction.followup.send("**Latest TOG links**\n" + "\n".join(rows), ephemeral=True)
    except Exception as exc:
        log.warning("List failed: %s", exc)
        await interaction.followup.send(f"Could not load links: {exc}", ephemeral=True)


@bot.tree.command(name="delete_link", description="Delete a TOG short link by its random code")
@app_commands.describe(code="The random code used as the workers.dev hostname")
async def delete_link(interaction: discord.Interaction, code: str) -> None:
    if not is_allowed(interaction):
        await deny(interaction)
        return
    await interaction.response.defer(thinking=True, ephemeral=True)
    try:
        await bot.api("bot_delete", code=code.strip())
        await interaction.followup.send(f"Deleted TOG link `{code.strip()}`.", ephemeral=True)
    except Exception as exc:
        log.warning("Delete failed: %s", exc)
        await interaction.followup.send(f"Could not delete that link: {exc}", ephemeral=True)


if __name__ == "__main__":
    bot.run(DISCORD_TOKEN, log_handler=None)
