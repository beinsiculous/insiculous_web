"""Freely licensed photographs of the actors, from Wikimedia Commons, with who took each and under what licence.

A character's picture on the fan wiki is a frame of the show and is the network's. What is shown instead is the
photograph Wikidata gives for the actor, and only when Commons says its licence is a free one. The address, the
photographer and the licence are kept; the photograph stays on Wikimedia's server.
"""
import html
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request

WIKIPEDIA = "https://en.wikipedia.org/w/api.php"
WIKIDATA = "https://www.wikidata.org/w/api.php"
COMMONS = "https://commons.wikimedia.org/w/api.php"
# Wikimedia refuses a request that does not say what is asking.
USER_AGENT = "ProfilePhotoReader/1.0 (a fan site's data step, run by hand; about twenty requests a run)"
TITLES_PER_REQUEST = 50
SECONDS_BETWEEN_REQUESTS = 1.5
# Wikimedia makes a picture at a few widths only, and this one covers the largest portrait on a sharp screen.
WIDTH_ASKED = 330
# What Wikidata calls acting: someone of the same name who is not an actor is somebody else.
ACTING = {"Q33999", "Q10800557", "Q10798782", "Q2405480", "Q2259451", "Q948329", "Q970153", "Q4610556"}
# Two actors share a name often enough that Wikipedia titles the page with what they do.
TITLE_ENDINGS = ("", " (actor)", " (actress)", " (American actor)", " (American actress)")
FREE = re.compile(r"^(CC BY|CC0|Public domain|PDM|GFDL|FAL|Attribution|No restrictions)", re.IGNORECASE)


class FetchFailed(Exception):
    pass


def ask(api, **parameters):
    """One API request, answered as parsed JSON. Raises FetchFailed after four tries."""
    parameters.update(format="json", formatversion="2")
    request = urllib.request.Request(api + "?" + urllib.parse.urlencode(parameters), headers={"User-Agent": USER_AGENT})
    problem = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=40) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as caught:
            problem = caught
            time.sleep(min(int(caught.headers.get("Retry-After") or 10), 60))
        except (OSError, ValueError) as caught:
            problem = caught
            time.sleep(3 * (attempt + 1))
    raise FetchFailed("could not read %s (%s)" % (api, problem))


def actor_named(infobox):
    """The actor the wiki's page for a character says plays them: the first it names, who is the adult where a
    child also played the part. None when the page names nobody."""
    line = re.search(r"\|\s*(?:actor|portrayed by|portrayer|played by|portrayed)\s*=\s*([^\n]*)", infobox or "", re.IGNORECASE)
    if not line:
        return None
    link = re.search(r"\[\[([^\]|]+)", line.group(1))
    name = link.group(1) if link else re.sub(r"[*'{}]|\(.*?\)|<[^>]*>", "", line.group(1))
    name = name.strip()
    return name if re.search(r"[A-Za-z]", name) else None


def plain_text(marked_up):
    """Commons gives a photographer as a piece of a web page; this is its words alone."""
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]*>", "", marked_up or ""))).strip()


def wikidata_items(titles):
    """Wikipedia title asked -> the Wikidata id of its page. A title with no page, or with a page that only lists
    the people of that name, is left out."""
    found = {}
    for start in range(0, len(titles), TITLES_PER_REQUEST):
        chunk = titles[start:start + TITLES_PER_REQUEST]
        query = ask(WIKIPEDIA, action="query", titles="|".join(chunk), redirects="1", prop="pageprops").get("query", {})
        hops = {hop["from"]: hop["to"] for hop in query.get("normalized", []) + query.get("redirects", [])}
        pages = {page["title"]: page.get("pageprops", {}) for page in query.get("pages", []) if not page.get("missing")}
        for asked in chunk:
            title = asked
            for _ in range(5):
                title = hops.get(title, title)
            properties = pages.get(title)
            if properties and properties.get("wikibase_item") and "disambiguation" not in properties:
                found[asked] = properties["wikibase_item"]
        time.sleep(SECONDS_BETWEEN_REQUESTS)
    return found


def pages_linking_to(titles, targets):
    """Those of the Wikipedia titles asked whose page links to any of the target pages."""
    linking = set()
    for start in range(0, len(titles), TITLES_PER_REQUEST):
        chunk = titles[start:start + TITLES_PER_REQUEST]
        query = ask(WIKIPEDIA, action="query", titles="|".join(chunk), redirects="1", prop="links", pltitles="|".join(targets), pllimit="max").get("query", {})
        hops = {hop["from"]: hop["to"] for hop in query.get("normalized", []) + query.get("redirects", [])}
        with_a_link = {page["title"] for page in query.get("pages", []) if page.get("links")}
        for asked in chunk:
            title = asked
            for _ in range(5):
                title = hops.get(title, title)
            if title in with_a_link:
                linking.add(asked)
        time.sleep(SECONDS_BETWEEN_REQUESTS)
    return linking


def actors_pictures(items):
    """Wikidata id -> the name of the Commons file Wikidata shows for that person, for each id that is a person
    who acts. None where Wikidata shows no picture."""
    pictures = {}
    items = sorted(set(items))
    for start in range(0, len(items), TITLES_PER_REQUEST):
        answer = ask(WIKIDATA, action="wbgetentities", ids="|".join(items[start:start + TITLES_PER_REQUEST]), props="claims")
        for item, entity in answer.get("entities", {}).items():
            claims = entity.get("claims", {})

            def values(name):
                return [claim["mainsnak"].get("datavalue", {}).get("value") for claim in claims.get(name, [])]

            is_a_person = any(isinstance(value, dict) and value.get("id") == "Q5" for value in values("P31"))
            acts = any(isinstance(value, dict) and value.get("id") in ACTING for value in values("P106"))
            if is_a_person and acts:
                pictures[item] = next((value for value in values("P18") if isinstance(value, str)), None)
        time.sleep(SECONDS_BETWEEN_REQUESTS)
    return pictures


def free_photographs(files):
    """Commons file name -> its address at the width asked, who made it, its licence and its page on Commons.
    A file whose licence is not a free one is left out."""
    photographs = {}
    for start in range(0, len(files), TITLES_PER_REQUEST):
        chunk = ["File:" + name for name in files[start:start + TITLES_PER_REQUEST]]
        query = ask(COMMONS, action="query", titles="|".join(chunk), prop="imageinfo", iiprop="url|extmetadata", iiurlwidth=str(WIDTH_ASKED),
                    iiextmetadatafilter="LicenseShortName|LicenseUrl|Artist|NonFree").get("query", {})
        hops = {hop["from"]: hop["to"] for hop in query.get("normalized", [])}
        pages = {page["title"]: page for page in query.get("pages", [])}
        for asked in chunk:
            described = (pages.get(hops.get(asked, asked), {}).get("imageinfo") or [{}])[0]
            about = described.get("extmetadata", {})
            licence = about.get("LicenseShortName", {}).get("value") or ""
            # The address comes with words for Wikimedia's own counting after a question mark, which a page has no use for.
            address = (described.get("thumburl") or described.get("url") or "").split("?")[0]
            if address and FREE.match(licence) and "NonFree" not in about:
                photographs[asked[len("File:"):]] = {
                    "picture": address, "author": plain_text(about.get("Artist", {}).get("value")) or "an unnamed photographer",
                    "licence": licence, "licenceUrl": about.get("LicenseUrl", {}).get("value") or None, "source": described.get("descriptionurl")}
        time.sleep(SECONDS_BETWEEN_REQUESTS)
    return photographs


def photographs_of(actors, shows, say=None):
    """actor's name -> a free photograph of them, as free_photographs gives it with the file's name. An actor
    Wikipedia has no page for, or Commons no free photograph of, is left out, and so is one whose Wikipedia page
    links to none of the shows: an actor of the same name is somebody else, and no picture is better than theirs."""
    file_of, title_of = {}, {}
    for ending in TITLE_ENDINGS:
        asked = {actor: actor + ending for actor in actors if actor not in file_of}
        if not asked:
            break
        items = wikidata_items(sorted(set(asked.values())))
        acting = actors_pictures(items.values())
        found = {actor: title for actor, title in asked.items() if items.get(title) in acting}
        file_of.update({actor: acting[items[title]] for actor, title in found.items()})
        title_of.update(found)
        if say:
            say("  %d of %d actors found on Wikipedia" % (len(file_of), len(actors)))
    in_a_show = pages_linking_to(sorted(title for actor, title in title_of.items() if file_of[actor]), shows)
    free = free_photographs(sorted({name for actor, name in file_of.items() if name and title_of[actor] in in_a_show}))
    return {actor: dict(free[name], file=name) for actor, name in file_of.items() if name in free and title_of[actor] in in_a_show}
