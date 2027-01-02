"""Reading pages from the fan wiki's API into a cache on this machine.

An answer is checked before it is kept, written under a temporary name and renamed, and an error is
never cached: a failed fetch stops the run, so it can never be read later as "this episode has no cases".
"""
import datetime
import json
import os
import sys
import time
import urllib.parse
import urllib.request

API = "https://greysanatomy.fandom.com/api.php"
USER_AGENT = "Mozilla/5.0 (episode notes reader)"
TITLES_PER_REQUEST = 40
SECONDS_BETWEEN_REQUESTS = 1.0


class FetchFailed(Exception):
    pass


def ask(parameters):
    """One API request, answered as parsed JSON. Raises FetchFailed after four tries."""
    query = dict(parameters, format="json", formatversion="2")
    request = urllib.request.Request(API + "?" + urllib.parse.urlencode(query), headers={"User-Agent": USER_AGENT})
    problem = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=40) as response:
                if response.status != 200:
                    raise FetchFailed("the wiki answered %s" % response.status)
                answer = json.loads(response.read().decode("utf-8"))
            if not isinstance(answer, dict) or "error" in answer:
                raise FetchFailed("the wiki answered an error: %s" % json.dumps(answer)[:200])
            return answer
        except Exception as caught:  # every failure is retried, then reported
            problem = caught
            time.sleep(3 * (attempt + 1))
    raise FetchFailed("could not read the wiki (%s)" % problem)


class Cache:
    """One file per page asked for, named by the title asked and whether only its first section was wanted."""

    def __init__(self, directory):
        self.directory = directory
        os.makedirs(directory, exist_ok=True)

    def path(self, asked, section):
        suffix = ".json" if section is None else ".section%s.json" % section
        return os.path.join(self.directory, urllib.parse.quote(asked, safe="") + suffix)

    def read(self, asked, section):
        try:
            with open(self.path(asked, section), encoding="utf-8") as handle:
                return json.load(handle)
        except (OSError, ValueError):
            return None

    def write(self, asked, section, page):
        path = self.path(asked, section)
        with open(path + ".tmp", "w", encoding="utf-8") as handle:
            json.dump(page, handle)
        os.replace(path + ".tmp", path)


def current_revisions(titles):
    """title asked -> the number of the page's latest revision, or None for a page the wiki does not have."""
    latest = {}
    for start in range(0, len(titles), TITLES_PER_REQUEST):
        chunk = titles[start:start + TITLES_PER_REQUEST]
        query = ask({"action": "query", "titles": "|".join(chunk), "redirects": "1", "prop": "revisions", "rvprop": "ids"}).get("query", {})
        hops = {hop["from"]: hop["to"] for hop in query.get("normalized", []) + query.get("redirects", [])}
        found = {page["title"]: page["revisions"][0]["revid"] for page in query.get("pages", []) if page.get("revisions")}
        for asked in chunk:
            title = asked
            for _ in range(5):
                title = hops.get(title, title)
            latest[asked] = found.get(title)
        time.sleep(SECONDS_BETWEEN_REQUESTS)
    return latest


def fetch_pages(titles, cache, section=None, refresh=False, changed_only=False, say=None):
    """title asked -> {title, revid, fetched, text}, or None for a page the wiki does not have.
    Redirects are followed, so 'title' is the page's own. A page already cached is not asked for again
    unless refresh is set, or changed_only is set and the wiki has a newer revision of it than the cache.
    A missing page is never cached."""
    pages, wanted = {}, []
    for asked in titles:
        cached = None if refresh else cache.read(asked, section)
        if cached:
            pages[asked] = cached
        else:
            wanted.append(asked)
    if changed_only and pages:
        latest = current_revisions(sorted(pages))
        stale = sorted(asked for asked in pages if latest[asked] != pages[asked]["revid"])
        for asked in stale:
            del pages[asked]
        wanted += stale
        if say:
            say("  changed on the wiki: %s" % (", ".join(stale) or "nothing"))
    today = datetime.date.today().isoformat()
    for start in range(0, len(wanted), TITLES_PER_REQUEST):
        chunk = wanted[start:start + TITLES_PER_REQUEST]
        parameters = {"action": "query", "titles": "|".join(chunk), "redirects": "1", "prop": "revisions",
                      "rvprop": "ids|content", "rvslots": "main"}
        if section is not None:
            parameters["rvsection"] = str(section)
        hops, found = {}, {}
        while True:
            answer = ask(parameters)
            query = answer.get("query")
            if not isinstance(query, dict) or not isinstance(query.get("pages"), list):
                raise FetchFailed("the wiki's answer has no pages in it")
            for hop in query.get("normalized", []) + query.get("redirects", []):
                hops[hop["from"]] = hop["to"]
            for page in query["pages"]:
                if "revisions" in page:
                    revision = page["revisions"][0]
                    found[page["title"]] = {"title": page["title"], "revid": revision["revid"], "fetched": today,
                                            "text": revision["slots"]["main"]["content"]}
            if "continue" not in answer:
                break
            parameters.update(answer["continue"])
        for asked in chunk:
            title = asked
            for _ in range(5):
                title = hops.get(title, title)
            pages[asked] = found.get(title)
            if pages[asked]:
                cache.write(asked, section, pages[asked])
        if say:
            say("  read %d of %d pages" % (min(start + TITLES_PER_REQUEST, len(wanted)), len(wanted)))
        time.sleep(SECONDS_BETWEEN_REQUESTS)
    return pages


def page_pictures(titles, say=None):
    """page title -> the address of the picture the wiki shows for that page. A page with none is left out.
    A title that the wiki spells another way or sends on to another page is answered under the title asked."""
    pictures = {}
    for start in range(0, len(titles), TITLES_PER_REQUEST):
        chunk = titles[start:start + TITLES_PER_REQUEST]
        query = ask({"action": "query", "titles": "|".join(chunk), "redirects": 1,
                     "prop": "pageimages", "piprop": "original", "pilimit": "max"}).get("query", {})
        hops = {hop["from"]: hop["to"] for hop in query.get("normalized", []) + query.get("redirects", [])}
        found = {page["title"]: page["original"]["source"] for page in query.get("pages", [])
                 if page.get("original", {}).get("source")}
        for asked in chunk:
            title = asked
            for _ in range(5):
                title = hops.get(title, title)
            if title in found:
                pictures[asked] = found[title]
        if say:
            say("  asked about %d of %d pages" % (min(start + TITLES_PER_REQUEST, len(titles)), len(titles)))
        time.sleep(SECONDS_BETWEEN_REQUESTS)
    return pictures


def search_titles(words, limit=8):
    """Page titles the wiki's own search offers for some words."""
    answer = ask({"action": "query", "list": "search", "srsearch": words, "srlimit": str(limit), "srnamespace": "0"})
    return [hit["title"] for hit in answer.get("query", {}).get("search", [])]


def progress(message):
    print(message, file=sys.stderr)
