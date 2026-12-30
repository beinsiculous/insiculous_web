"""A song's page on Apple Music, found through Apple's public search, which needs no key.

A link is kept only when both the title and the performer agree with what the wiki says: a song of
the same name by someone else, a cover or nothing at all leaves the song without a link.
"""
import json
import re
import urllib.parse
import urllib.request

SEARCH = "https://itunes.apple.com/search"
SECONDS_BETWEEN_LOOKUPS = 3.2  # Apple asks for about twenty a minute


def squash(text):
    return re.sub(r"[^a-z0-9]", "", text.lower())


def matching_link(song, performer, results):
    """The link of the first result whose title starts as the song does and whose artist is the performer, or None."""
    wanted_song, wanted_performer = squash(song), squash(performer)
    if not wanted_song or not wanted_performer:
        return None
    for result in results:
        title, artist = squash(result.get("trackName", "")), squash(result.get("artistName", ""))
        if title.startswith(wanted_song) and artist and (wanted_performer in artist or artist in wanted_performer) and result.get("trackViewUrl"):
            return re.sub(r"[?&]uo=\d+", "", result["trackViewUrl"])
    return None


def look_up(song, performer):
    """Apple's results for a song. Raises OSError or ValueError when Apple cannot be read."""
    url = SEARCH + "?" + urllib.parse.urlencode({"term": "%s %s" % (song, performer), "entity": "song", "limit": "8"})
    with urllib.request.urlopen(url, timeout=30) as response:
        return json.loads(response.read().decode("utf-8")).get("results", [])
