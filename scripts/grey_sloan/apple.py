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


def is_the_song(song, performer, title, artist):
    """Whether a result is the wiki's song: its title starts as the song does and its artist is the performer.
    The one rule for every music service, so a song is not one thing on Apple Music and another on Spotify."""
    wanted_song, wanted_performer = squash(song), squash(performer)
    title, artist = squash(title), squash(artist)
    return bool(wanted_song and wanted_performer and artist) and title.startswith(wanted_song) and (wanted_performer in artist or artist in wanted_performer)


def matching_link(song, performer, results):
    """The link of the first result that is the song, or None."""
    for result in results:
        if is_the_song(song, performer, result.get("trackName", ""), result.get("artistName", "")) and result.get("trackViewUrl"):
            return re.sub(r"[?&]uo=\d+", "", result["trackViewUrl"])
    return None


def look_up(song, performer):
    """Apple's results for a song. Raises OSError or ValueError when Apple cannot be read."""
    url = SEARCH + "?" + urllib.parse.urlencode({"term": "%s %s" % (song, performer), "entity": "song", "limit": "8"})
    with urllib.request.urlopen(url, timeout=30) as response:
        return json.loads(response.read().decode("utf-8")).get("results", [])
