import os
import sys

import aiohttp
from aiohttp import web

from .api import http
from .api.http import auth, catalog, discord_speaking, mods, notifications, rooms, server, users, version
from .api.socket.character_images import upload_character_images
from .app import app as main_app
from .config import cfg
from .storage import get_storage
from .storage.local import LocalStorageBackend
from .utils import FILE_DIR, STATIC_DIR

subpath = os.environ.get("PA_BASEPATH", "/")
if subpath[-1] == "/":
    subpath = subpath[:-1]


def __replace_config_data(data: bytes) -> bytes:
    config = cfg()

    if not config.general.allow_signups:
        data = data.replace(b'name="PA-signup" content="true"', b'name="PA-signup" content="false"')
    if not config.mail or not config.mail.enabled:
        data = data.replace(b'name="PA-mail" content="true"', b'name="PA-mail" content="false"')
    return data


async def root(request):
    template = "index.html"
    with open(FILE_DIR / "templates" / template, "rb") as f:  # noqa: ASYNC230
        data = __replace_config_data(f.read())
        return web.Response(body=data, content_type="text/html")


async def root_dev(request):
    port = 8080
    target_url = f"http://localhost:{port}{request.rel_url}"
    data = await request.read()
    async with (
        aiohttp.ClientSession() as client,
        client.get(target_url, headers=request.headers, data=data) as response,
    ):
        raw = __replace_config_data(await response.read())
    return web.Response(body=raw, status=response.status, headers=response.headers)


async def login_not_available(request):
    return web.Response(status=204)


async def empty_response(request):
    return web.Response(status=204)


# MAIN ROUTES

storage = get_storage()
if isinstance(storage, LocalStorageBackend):
    main_app.router.add_static(f"{subpath}/static/assets", storage.assets_dir)
main_app.router.add_get(f"{subpath}/static/mods-dev/{{tag}}/{{filepath:.+}}", mods.serve_dev)
main_app.router.add_static(f"{subpath}/static", STATIC_DIR)
main_app.router.add_get(f"{subpath}/api/auth", auth.is_authed)
main_app.router.add_get(f"{subpath}/auth/login", login_not_available)
main_app.router.add_post(f"{subpath}/api/users/email", users.set_email)
main_app.router.add_post(f"{subpath}/api/users/password", users.set_password)
main_app.router.add_post(f"{subpath}/api/users/delete", users.delete_account)
main_app.router.add_post(f"{subpath}/api/login", auth.login)
main_app.router.add_post(f"{subpath}/api/register", auth.register)
main_app.router.add_post(f"{subpath}/api/logout", auth.logout)
main_app.router.add_get(f"{subpath}/api/sso", auth.sso_login)
main_app.router.add_post(f"{subpath}/api/sync-ficha", auth.sync_ficha)
main_app.router.add_post(f"{subpath}/api/sync-condition", auth.sync_condition)
main_app.router.add_get(f"{subpath}/api/mapas", auth.list_mapas)
main_app.router.add_post(f"{subpath}/api/mapas", auth.create_mapa)
main_app.router.add_post(f"{subpath}/api/associar-mapa", auth.associar_personagem_mapa)
main_app.router.add_post(f"{subpath}/api/revogar-mapa", auth.revogar_acesso_mapa)
main_app.router.add_post(f"{subpath}/api/forgot-password", auth.forgot_password)
main_app.router.add_post(f"{subpath}/api/reset-password", auth.reset_password)
main_app.router.add_get(f"{subpath}/api/server/upload_limit", server.get_limit)
main_app.router.add_get(f"{subpath}/api/rooms", rooms.get_list)
main_app.router.add_post(f"{subpath}/api/rooms", rooms.create)
main_app.router.add_patch(f"{subpath}/api/rooms/{{creator}}/{{roomname}}", rooms.patch)
main_app.router.add_delete(f"{subpath}/api/rooms/{{creator}}/{{roomname}}", rooms.delete)
main_app.router.add_patch(f"{subpath}/api/rooms/{{creator}}/{{roomname}}/info", rooms.set_info)
main_app.router.add_get(f"{subpath}/api/rooms/{{creator}}/{{roomname}}/export", rooms.export)
main_app.router.add_get(f"{subpath}/api/rooms/{{creator}}/export", rooms.export_all)
main_app.router.add_post(f"{subpath}/api/rooms/import/{{name}}", rooms.import_info)
main_app.router.add_post(f"{subpath}/api/rooms/import/{{name}}/{{chunk}}", rooms.import_chunk)
main_app.router.add_post(f"{subpath}/api/invite", http.claim_invite)
main_app.router.add_get(f"{subpath}/api/version", version.get_version)
main_app.router.add_get(f"{subpath}/api/notifications", notifications.collect)
main_app.router.add_get(f"{subpath}/api/catalog", catalog.get_catalog)
main_app.router.add_post(f"{subpath}/api/character-images/upload", upload_character_images)
main_app.router.add_post(f"{subpath}/api/discord-speaking", discord_speaking.discord_speaking)
main_app.router.add_post(f"{subpath}/api/mod/upload", mods.upload)

game_route = f"{subpath}/game/{{creator}}/{{room}}"
if "dev" in sys.argv:
    main_app.router.add_get(game_route, root_dev)
else:
    main_app.router.add_get(game_route, root)

main_app.router.add_route("*", f"{subpath}/{{tail:.*}}", empty_response)
