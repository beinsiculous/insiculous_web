"""A song's page on Spotify, found through Spotify's search.

Spotify answers only with a token. The one used here was given by the owner of a personal Spotify app, on
their own computer, and is kept outside every repository: SPOTIFY_DIRECTORY holds token.json and
client-id.txt, and nothing of either is ever written here. A link is kept by the rule Apple Music's is
(apple.is_the_song), and the search results are compared and dropped: only the address of the song is kept.
"""
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

from . import apple

SEARCH = "https://api.spotify.com/v1/search"
TOKENS = "https://accounts.spotify.com/api/token"
SPOTIFY_DIRECTORY = os.environ.get("GREY_SLOAN_SPOTIFY_DIRECTORY", os.path.expanduser("~/.local/share/spotify-playlist"))
SECONDS_BETWEEN_LOOKUPS = 1.5  # Spotify publishes no number and limits a burst, so the lookups are spread out
TRIES_WHEN_RATE_LIMITED = 3
SECONDS_BEFORE_EXPIRY_TO_REFRESH = 60


class Stopped(Exception):
    """Spotify cannot be asked any more for now; the message says why and what to do."""


def matching_link(song, performer, tracks):
    """The link of the first track that is the song by any one of its artists, or by all of them together, or None."""
    for track in tracks:
        artists = [artist.get("name", "") for artist in track.get("artists", [])]
        link = track.get("external_urls", {}).get("spotify")
        if link and any(apple.is_the_song(song, performer, track.get("name", ""), artist) for artist in artists + [" ".join(artists)]):
            return link
    return None


def read_token():
    try:
        with open(os.path.join(SPOTIFY_DIRECTORY, "token.json"), encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError):
        raise Stopped("there is no Spotify permission saved in %s. Give it again with authorize.mjs there." % SPOTIFY_DIRECTORY)


def write_token(token):
    path = os.path.join(SPOTIFY_DIRECTORY, "token.json")
    with os.fdopen(os.open(path + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as handle:
        json.dump(token, handle)
    os.replace(path + ".tmp", path)


def refreshed(token):
    """The token with a new access token. Raises Stopped when Spotify will not renew it."""
    try:
        with open(os.path.join(SPOTIFY_DIRECTORY, "client-id.txt"), encoding="utf-8") as handle:
            client_id = handle.read().strip()
        body = urllib.parse.urlencode({"grant_type": "refresh_token", "refresh_token": token["refreshToken"], "client_id": client_id}).encode()
        with urllib.request.urlopen(urllib.request.Request(TOKENS, data=body), timeout=30) as response:
            answer = json.loads(response.read().decode("utf-8"))
    except (OSError, ValueError, KeyError) as problem:
        raise Stopped("Spotify would not renew the permission (%s). Give it again with authorize.mjs in %s." % (problem, SPOTIFY_DIRECTORY))
    token = dict(token, accessToken=answer["access_token"], refreshToken=answer.get("refresh_token", token["refreshToken"]),
                 expiresAtSeconds=int(time.time()) + int(answer["expires_in"]))
    write_token(token)
    return token


def access_token():
    token = read_token()
    if token.get("expiresAtSeconds", 0) - SECONDS_BEFORE_EXPIRY_TO_REFRESH < time.time():
        token = refreshed(token)
    return token["accessToken"]


def refusal(problem):
    """(reason, seconds to wait) of a refused request, as far as Spotify said."""
    try:
        reason = json.loads(problem.read().decode("utf-8")).get("error", {}).get("reason")
    except (OSError, ValueError, AttributeError):
        reason = None
    waits = problem.headers.get("Retry-After", "")
    return reason, int(waits) if waits.isdigit() else None


def look_up(song, performer):
    """Spotify's tracks for a song. Raises Stopped when Spotify refuses, with what to do about it."""
    url = SEARCH + "?" + urllib.parse.urlencode({"q": "%s %s" % (song, performer), "type": "track", "limit": "10"})
    renewed = False
    for attempt in range(TRIES_WHEN_RATE_LIMITED + 1):
        try:
            request = urllib.request.Request(url, headers={"Authorization": "Bearer " + access_token()})
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.loads(response.read().decode("utf-8")).get("tracks", {}).get("items", [])
        except urllib.error.HTTPError as problem:
            reason, seconds = refusal(problem)
            if problem.code == 429 and reason == "QUOTA_EXCEEDED":
                raise Stopped("Spotify's quota for this account is used up%s. Nothing is asked again until then."
                              % (": it says to wait %d minutes" % (seconds // 60 + 1) if seconds is not None else ""))
            if problem.code == 429 and attempt < TRIES_WHEN_RATE_LIMITED:
                time.sleep(seconds if seconds is not None else 1)
            elif problem.code == 429:
                raise Stopped("Spotify is still limiting the rate after %d tries" % (TRIES_WHEN_RATE_LIMITED + 1))
            elif problem.code == 401 and not renewed:
                refreshed(read_token())
                renewed = True
            elif problem.code == 403:
                raise Stopped("Spotify refused (403): the app's owner has no Premium, the account is not on the app's list of users, or a permission is missing")
            else:
                raise Stopped("Spotify answered %d for '%s'" % (problem.code, song))
        except (OSError, ValueError) as problem:
            raise Stopped("Spotify could not be read (%s)" % problem)
    raise Stopped("Spotify could not be read")
