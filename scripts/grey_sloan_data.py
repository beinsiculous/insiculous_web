#!/usr/bin/env python3
"""The Grey Sloan data step, run by hand. Never part of a build: a deploy must not wait on the wiki.

    python3 scripts/grey_sloan_data.py find      # name the wiki page of each episode that has none yet
    python3 scripts/grey_sloan_data.py mine      # read every episode's cases and songs from the wiki (--refresh reads all again, --changed only what the wiki has changed)
    python3 scripts/grey_sloan_data.py songs     # look up Apple Music links for songs not yet looked up (slow: about twenty a minute)
    python3 scripts/grey_sloan_data.py spotify   # look up Spotify links the same way, with the permission saved on this computer (scripts/grey_sloan/spotify.py)
    python3 scripts/grey_sloan_data.py pictures  # ask the wiki where the picture of each person, patient and place is (after build, then build again; run again when one breaks)
    python3 scripts/grey_sloan_data.py photos    # find a freely licensed photograph of each profile's actor on Wikimedia Commons, with its credit (after build, then build again)
    python3 scripts/grey_sloan_data.py locations # read the wiki's page for each place: who it names
    python3 scripts/grey_sloan_data.py schools   # read who the wiki's page for each school or hospital lists as its alumni
    python3 scripts/grey_sloan_data.py crew      # find which directors and writers have a page on the wiki
    python3 scripts/grey_sloan_data.py interns   # read the wiki's list of each class of interns, and who left it
    python3 scripts/grey_sloan_data.py build     # M's files and the mined data, into the JSON the pages draw
"""
import argparse
import datetime
import json
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from grey_sloan import apple, assemble, commons, spotify, tables, wiki, wikitext  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "src", "data", "grey-sloan")
BY_HAND = os.path.join(DATA, "by-hand")
CACHE = os.path.join(ROOT, ".cache", "grey-sloan")
PORTRAITS = os.path.join(ROOT, "public", "grey-sloan", "portraits")
# Whose pictures the pages show: "wiki" for the fan wiki's, "commons" for the actors' photographs from Wikimedia
# Commons, which are kept ready in actor-photos.json. Run build after a change. A drawing wins over a
# photograph from Commons, and stands in only where the wiki has no picture.
PICTURES_FROM = "wiki"
# Wikipedia's pages for the shows. An actor's page links to one of them, or the page is of somebody else of that name.
SHOW_PAGES = ("Grey's Anatomy", "Private Practice (TV series)", "Station 19")
BUILDING_NAMES = ("Grey Sloan Memorial", "Seattle Grace")


def write_json(name, value):
    path = os.path.join(DATA, name)
    with open(path + ".tmp", "w", encoding="utf-8") as handle:
        json.dump(value, handle, ensure_ascii=False, indent=1, sort_keys=True)
        handle.write("\n")
    os.replace(path + ".tmp", path)


def read_json(name, otherwise):
    try:
        with open(os.path.join(DATA, name), encoding="utf-8") as handle:
            return json.load(handle)
    except OSError:
        return otherwise


def page_is_episode(page, episode):
    identity = page and wikitext.episode_identity(page["text"])
    return bool(identity) and identity[0] == episode["tag"] and identity[1] == episode["Season"]


def find(arguments):
    """Names the wiki page of each episode wiki-pages.csv does not have: by the sheet's title, then by the wiki's search."""
    episodes = tables.read_episodes(os.path.join(BY_HAND, "episodes.csv"))
    path = os.path.join(DATA, "wiki-pages.csv")
    known = tables.read_wiki_pages(path)
    cache = wiki.Cache(CACHE)
    missing = [episode for episode in episodes if (episode["Show"], episode["Season"], episode["Episode"]) not in known]
    candidates = {episode["order"]: [episode["title"], "%s (%s)" % (episode["title"], episode["Show"]), "%s (%s)" % (episode["title"], episode["tag"])]
                  for episode in missing}
    pages = wiki.fetch_pages(sorted({title for titles in candidates.values() for title in titles}), cache, say=wiki.progress)
    for episode in missing:
        chosen = [pages[title]["title"] for title in candidates[episode["order"]] if page_is_episode(pages.get(title), episode)][:1]
        if not chosen:
            offered = wiki.search_titles(re.sub(r"\s*\(Part \d\)", "", episode["title"]))
            found = wiki.fetch_pages(offered, cache)
            matches = [found[title] for title in offered if page_is_episode(found.get(title), episode)]
            for number in episode["numbers"]:
                for page in matches:
                    written = re.findall(r"\d+", wikitext.episode_identity(page["text"])[2])
                    if written[:1] == [str(number)] and page["title"] not in chosen:
                        chosen.append(page["title"])
                        break
        if chosen:
            known[(episode["Show"], episode["Season"], episode["Episode"])] = chosen
        else:
            print("no wiki page found for %s, %s" % (episode["key"], episode["title"]))
    tables.write_wiki_pages(path, episodes, known)
    print("%d of %d episodes have a wiki page named" % (sum(1 for episode in episodes if (episode["Show"], episode["Season"], episode["Episode"]) in known), len(episodes)))


def mine(arguments):
    """Reads each episode's page into mined.json: its cases, its songs, and which revision of the page said so."""
    episodes = tables.read_episodes(os.path.join(BY_HAND, "episodes.csv"))
    known = tables.read_wiki_pages(os.path.join(DATA, "wiki-pages.csv"))
    cache = wiki.Cache(CACHE)
    titles = sorted({title for titles in known.values() for title in titles})
    pages = wiki.fetch_pages(titles, cache, refresh=arguments.refresh, changed_only=arguments.changed, say=wiki.progress)
    mined, unnamed = {}, []
    for episode in episodes:
        named = known.get((episode["Show"], episode["Season"], episode["Episode"]))
        if not named:
            unnamed.append(episode["key"])
            continue
        record = {"pages": [], "cases": None, "songs": [], "cast": []}
        for title in named:
            page = pages.get(title)
            if not page_is_episode(page, episode):
                raise SystemExit("%s: the wiki page '%s' is missing or is not that episode. Fix its row in wiki-pages.csv." % (episode["key"], title))
            record["pages"].append({"title": page["title"], "revid": page["revid"], "fetched": page["fetched"]})
            cases = wikitext.medical_notes(page["text"])
            if cases is not None:
                record["cases"] = (record["cases"] or []) + cases
            record["songs"] += wikitext.music(page["text"])
            record["cast"] += [character for character in wikitext.cast(page["text"]) if character not in record["cast"]]
        mined[episode["key"]] = record

    linked = sorted({name for record in mined.values() for case in (record["cases"] or [])
                     for name in [doctor["name"] for doctor in case["doctors"] if doctor["name"]] + case["patientLinks"]})
    credited = {doctor["name"] for record in mined.values() for case in (record["cases"] or []) for doctor in case["doctors"] if doctor["name"]}
    people_pages = wiki.fetch_pages(sorted(credited), cache, section=0, refresh=arguments.refresh, changed_only=arguments.changed, say=wiki.progress)
    relatives = {name: wikitext.family(page["text"]) for name, page in people_pages.items() if page}
    linked = sorted(set(linked) | {character for record in mined.values() for character in record["cast"]}
                    | {relative["name"] for listed in relatives.values() for relative in listed})
    own_title = {name: page["title"] for name, page in people_pages.items() if page}
    own_title.update(resolve_titles([name for name in linked if name not in own_title], cache, arguments.refresh))
    people = {}
    for name in credited:
        page = people_pages.get(name)
        if page:
            workplace = wikitext.infobox_field(page["text"], "workplace")
            people[page["title"]] = {"worksInBuilding": any(building in workplace for building in BUILDING_NAMES),
                                     "family": [dict(relative, name=own_title.get(relative["name"], relative["name"])) for relative in relatives[name]],
                                     "positions": wikitext.positions(page["text"]), "diedYear": wikitext.year_died(page["text"])}
    for record in mined.values():
        record["cast"] = list(dict.fromkeys(own_title.get(character, character) for character in record["cast"]))
        for case in record["cases"] or []:
            case["patientLinks"] = [own_title.get(name, name) for name in case["patientLinks"]]
            for doctor in case["doctors"]:
                if doctor["name"]:
                    doctor["name"] = own_title.get(doctor["name"], doctor["name"])
    patients = sorted({name for record in mined.values() for case in record["cases"] or [] for name in case["patientLinks"]})
    patient_pages = wiki.fetch_pages(patients, cache, section=0, refresh=arguments.refresh, changed_only=arguments.changed, say=wiki.progress)
    fates = {name: wikitext.fate(page["text"]) for name, page in patient_pages.items() if page}
    # A patient's own page has the word for each relative ("aunt", "godmother"), which nobody else's page gives.
    patients_family = {page["title"]: wikitext.family(page["text"]) for page in patient_pages.values() if page and page["title"] not in people}
    own_title.update(resolve_titles(sorted({relative["name"] for listed in patients_family.values() for relative in listed} - set(own_title)), cache, arguments.refresh))
    write_json("mined.json", {"minedOn": datetime.date.today().isoformat(), "episodes": mined, "people": people,
                              "patientsFamily": {name: [dict(relative, name=own_title.get(relative["name"], relative["name"])) for relative in listed]
                                                 for name, listed in sorted(patients_family.items()) if listed},
                              "patients": {name: fate for name, fate in fates.items() if fate["status"]}})
    print("%d episodes mined, %d cases, %d songs, %d people credited" % (
        len(mined), sum(len(record["cases"] or []) for record in mined.values()),
        sum(len(record["songs"]) for record in mined.values()), len(people)))
    if unnamed:
        print("no wiki page is named for: %s. Run find." % ", ".join(unnamed))


def resolve_titles(names, cache, refresh):
    """name as linked -> the page's own title, following redirects, without reading the pages."""
    path = os.path.join(CACHE, "resolved-titles.json")
    try:
        resolved = {} if refresh else json.load(open(path, encoding="utf-8"))
    except (OSError, ValueError):
        resolved = {}
    wanted = [name for name in names if name not in resolved]
    for start in range(0, len(wanted), 50):
        chunk = wanted[start:start + 50]
        answer = wiki.ask({"action": "query", "titles": "|".join(chunk), "redirects": "1"})
        hops = {hop["from"]: hop["to"] for hop in answer["query"].get("normalized", []) + answer["query"].get("redirects", [])}
        for name in chunk:
            title = name
            for _ in range(5):
                title = hops.get(title, title)
            resolved[name] = title
        time.sleep(0.5)
    with open(path + ".tmp", "w", encoding="utf-8") as handle:
        json.dump(resolved, handle)
    os.replace(path + ".tmp", path)
    return {name: resolved[name] for name in names}


def look_up_songs(file_name, link_of, seconds_between, failures, limit):
    """Looks up each song not yet in file_name. An answer of 'no match' is kept too, so it is not asked again."""
    mined = read_json("mined.json", None)
    if mined is None:
        raise SystemExit("there is no mined.json yet. Run mine first.")
    links = read_json(file_name, {})
    wanted = {}
    for record in mined["episodes"].values():
        for song in record["songs"]:
            if assemble.song_key(song) not in links:
                wanted.setdefault(assemble.song_key(song), song)
    wanted = list(wanted.items())[:limit] if limit else list(wanted.items())
    print("%d songs to look up" % len(wanted))
    for count, (key, song) in enumerate(wanted, start=1):
        try:
            links[key] = link_of(song["song"], song["performer"])
        except failures as problem:
            print("stopped at '%s': %s. Run this again to go on." % (song["song"], problem))
            break
        if count % 20 == 0 or count == len(wanted):
            write_json(file_name, links)
            wiki.progress("  %d of %d" % (count, len(wanted)))
        time.sleep(seconds_between)
    write_json(file_name, links)
    print("%d songs looked up so far, %d with a link" % (len(links), sum(1 for link in links.values() if link)))


def songs(arguments):
    look_up_songs("apple-links.json", lambda song, performer: apple.matching_link(song, performer, apple.look_up(song, performer)),
                  apple.SECONDS_BETWEEN_LOOKUPS, (OSError, ValueError), arguments.limit)


def spotify_songs(arguments):
    look_up_songs("spotify-links.json", lambda song, performer: spotify.matching_link(song, performer, spotify.look_up(song, performer)),
                  spotify.SECONDS_BETWEEN_LOOKUPS, spotify.Stopped, arguments.limit)


def pictures(arguments):
    """Writes pictures.json: where the wiki keeps the picture of each person it credits on a case, each patient whose
    name on a case is a link, each profile and each place. Only the address is kept. The pictures are the network's
    and stay on the wiki's server; none is copied here."""
    mined = read_json("mined.json", None)
    if mined is None:
        raise SystemExit("there is no mined.json yet. Run mine first.")
    patients = {link for episode in mined["episodes"].values() if episode for case in episode.get("cases") or [] for link in case["patientLinks"]}
    profiled = {doctor["wikiTitle"] for doctor in read_json("doctors.json", [])}
    places = set(read_json("locations-mined.json", {"locations": {}})["locations"])
    asked = sorted(set(mined["people"]) | patients | profiled | places)
    found = wiki.page_pictures(asked, say=wiki.progress)
    write_json("pictures.json", found)
    print("%d of %d people and places have a picture on the wiki" % (len(found), len(asked)))


def photographs_by_hand():
    """actor -> the photograph M chose for them in actor-photos.csv, where Commons says its licence is a free one."""
    chosen = tables.read_actor_photos(os.path.join(BY_HAND, "actor-photos.csv"))
    free = commons.free_photographs(sorted({choice["file"] for choice in chosen.values()}))
    return {actor: dict(free[choice["file"]], file=choice["file"], **({"group": True} if choice["group"] else {}))
            for actor, choice in chosen.items() if choice["file"] in free}


def photos(arguments):
    """Writes actor-photos.json: for each profile, the actor the wiki's page says plays them, and a freely licensed
    photograph of that actor from Wikimedia Commons with who took it and its licence. They are
    shown when PICTURES_FROM says so, and a profile with none then says when the wiki's page has one (wikiPicture). Reads the profiles from doctors.json and each one's page from the
    cache, so it runs after mine and build, and build runs again after it."""
    cache = wiki.Cache(CACHE)
    actor_of, on_the_wiki = {}, {}
    for doctor in read_json("doctors.json", []):
        page = cache.read(doctor["wikiTitle"], 0) or cache.read(doctor["wikiTitle"], None)
        actor = commons.actor_named(page.get("text")) if page else None
        if actor:
            actor_of[doctor["wikiTitle"]] = actor
        on_the_wiki[doctor["wikiTitle"]] = bool(page) and wikitext.has_picture(page.get("text") or "")
    found = commons.photographs_of(sorted(set(actor_of.values())), SHOW_PAGES, say=wiki.progress)
    found.update(photographs_by_hand())
    write_json("actor-photos.json", {title: dict(found.get(actor_of.get(title), {}), wikiPicture=pictured, **({"actor": actor_of[title]} if title in actor_of else {}))
                                     for title, pictured in on_the_wiki.items() if pictured or title in actor_of})
    print("%d of %d profiles have a free photograph of their actor" % (sum(1 for actor in actor_of.values() if actor in found), len(actor_of)))


def locations(arguments):
    """Writes locations-mined.json: every page the wiki files under Locations, the pages each links to (by their
    own titles, so a nickname's link still finds the person)."""
    cache = wiki.Cache(CACHE)
    titles, parameters = [], {"action": "query", "list": "categorymembers", "cmtitle": "Category:Locations", "cmnamespace": "0", "cmlimit": "500"}
    while True:
        answer = wiki.ask(parameters)
        titles += [member["title"] for member in answer["query"]["categorymembers"]]
        if "continue" not in answer:
            break
        parameters.update(answer["continue"])
    pages = wiki.fetch_pages(sorted(titles), cache, refresh=arguments.refresh, changed_only=arguments.changed, say=wiki.progress)
    linked = {title: wikitext.linked_titles(page["text"]) for title, page in pages.items() if page}
    own_title = resolve_titles(sorted({link for links in linked.values() for link in links}), cache, arguments.refresh)
    write_json("locations-mined.json", {"minedOn": datetime.date.today().isoformat(), "locations": {
        title: {"revid": pages[title]["revid"],
                "links": sorted({own_title[link] for link in links} - {title})} for title, links in linked.items()}})
    print("%d places read from the wiki" % len(linked))


def schools(arguments):
    """Writes schools-mined.json: each page the wiki files under Schools or Locations that lists alumni, a hospital
    where someone trained included, with what it says of each."""
    cache = wiki.Cache(CACHE)
    titles = set()
    for category in ("Category:Schools", "Category:Locations"):
        members = wiki.ask({"action": "query", "list": "categorymembers", "cmtitle": category, "cmnamespace": "0", "cmlimit": "500"})
        titles |= {member["title"] for member in members["query"]["categorymembers"]}
    titles = sorted(titles)
    pages = wiki.fetch_pages(titles, cache, refresh=True, say=wiki.progress)
    listed = {title: wikitext.alumni(page["text"]) for title, page in pages.items() if page}
    own_title = resolve_titles(sorted({person["name"] for people in listed.values() for person in people}), cache, False)
    write_json("schools-mined.json", {"minedOn": datetime.date.today().isoformat(), "schools": {
        title: [dict(person, name=own_title[person["name"]]) for person in people] for title, people in listed.items() if people}})
    print("%d schools with alumni, %d alumni" % (sum(1 for people in listed.values() if people), sum(len(people) for people in listed.values())))


CREDIT_SEPARATORS = r"\s*&\s*|,\s*|\n|Teleplay by\s*:\s*|Story by\s*:\s*"


def crew(arguments):
    """Writes crew-mined.json: each director and writer the episodes name who has a page on the wiki, with that
    page's title. A name with no page is left out, so the page links only where there is somewhere to go."""
    names = sorted({name.strip() for episode in read_json("episodes.json", []) for credit in (episode["director"], episode["writer"])
                    for name in re.split(CREDIT_SEPARATORS, credit) if name.strip()})
    pages = {}
    for start in range(0, len(names), 50):
        chunk = names[start:start + 50]
        answer = wiki.ask({"action": "query", "titles": "|".join(chunk), "redirects": "1"})
        hops = {hop["from"]: hop["to"] for hop in answer["query"].get("normalized", []) + answer["query"].get("redirects", [])}
        there = {page["title"] for page in answer["query"].get("pages", []) if not page.get("missing") and not page.get("invalid")}
        for name in chunk:
            title = name
            for _ in range(5):
                title = hops.get(title, title)
            if title in there:
                pages[name] = title
    write_json("crew-mined.json", {"minedOn": datetime.date.today().isoformat(), "pages": pages})
    print("%d directors and writers named, %d with a page on the wiki" % (len(names), len(pages)))


def interns(arguments):
    """Writes interns-mined.json: the classes of interns on the wiki's Internship page, each intern by their page's own title."""
    cache = wiki.Cache(CACHE)
    page = wiki.fetch_pages(["Internship"], cache, refresh=True)["Internship"]
    if not page:
        raise SystemExit("the wiki has no page called Internship any more")
    classes = wikitext.intern_classes(page["text"])
    own_title = resolve_titles(sorted({intern["name"] for listed in classes for intern in listed["interns"] if intern["name"]}), cache, False)
    for listed in classes:
        for intern in listed["interns"]:
            intern["name"] = own_title.get(intern["name"], intern["name"])
    write_json("interns-mined.json", {"minedOn": datetime.date.today().isoformat(), "revid": page["revid"], "classes": classes})
    print("%d classes of interns, %d interns" % (len(classes), sum(len(listed["interns"]) for listed in classes)))


def drawn_portraits():
    """The slugs of the profiles that have a drawing of their own, a file named for the slug in the portraits folder."""
    try:
        return {name[:-len(".png")] for name in os.listdir(PORTRAITS) if name.endswith(".png")}
    except OSError:
        return set()


def build(arguments):
    episodes = tables.read_episodes(os.path.join(BY_HAND, "episodes.csv"))
    index = tables.EpisodeIndex(episodes)
    mined = read_json("mined.json", None)
    if mined is None:
        raise SystemExit("there is no mined.json yet. Run mine first.")
    wiki_pictures = read_json("pictures.json", {}) if PICTURES_FROM == "wiki" else None
    kinds = tables.read_connection_kinds(os.path.join(BY_HAND, "connection-kinds.csv"))
    episodes_out, doctors, about = assemble.build(
        episodes, mined["episodes"], mined["people"],
        roles=tables.read_roles(os.path.join(DATA, "roles.csv")),
        building=tables.read_building(os.path.join(BY_HAND, "building.csv")),
        schools=tables.read_schools(os.path.join(BY_HAND, "schools.csv")),
        connections=tables.read_connections(os.path.join(BY_HAND, "connections.csv"), kinds, index),
        patient_notes=tables.read_patient_notes(os.path.join(BY_HAND, "patient-notes.csv"), index),
        cases_by_hand=tables.read_cases_by_hand(os.path.join(BY_HAND, "cases-by-hand.csv"), index),
        song_links=tables.read_song_links(os.path.join(BY_HAND, "song-links.csv"), index),
        apple_links=read_json("apple-links.json", {}),
        spotify_links=read_json("spotify-links.json", {}),
        photos=read_json("actor-photos.json", {}),
        wiki_pictures=wiki_pictures,
        drawn=drawn_portraits(),
        patients=mined.get("patients", {}),
        patients_family=mined.get("patientsFamily", {}),
        titles_by_hand=tables.read_titles(os.path.join(BY_HAND, "titles.csv"), index),
        schools_mined=read_json("schools-mined.json", {"schools": {}})["schools"],
        intern_classes=read_json("interns-mined.json", {"classes": []})["classes"],
        intern_rows=tables.read_intern_classes(os.path.join(BY_HAND, "intern-classes.csv"), index))
    places = assemble.build_locations(read_json("locations-mined.json", {"locations": {}})["locations"],
                                      tables.read_locations(os.path.join(BY_HAND, "locations.csv"), index), doctors, episodes_out, mined["episodes"], wiki_pictures)
    about["minedOn"] = mined["minedOn"]
    about["connectionKinds"] = sorted(kinds)
    write_json("episodes.json", episodes_out)
    write_json("doctors.json", doctors)
    write_json("locations.json", places)
    write_json("about.json", about)
    print("%(episodes)d episodes, %(cases)d cases, %(doctors)d doctors, %(songs)d songs (%(songsWithLink)d with a link)" % about)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    steps = parser.add_subparsers(dest="step", required=True)
    steps.add_parser("find").set_defaults(run=find)
    mining = steps.add_parser("mine")
    mining.add_argument("--refresh", action="store_true", help="read every page again instead of trusting the cache")
    mining.add_argument("--changed", action="store_true", help="read again only the pages the wiki has a newer revision of")
    mining.set_defaults(run=mine)
    looking = steps.add_parser("songs")
    looking.add_argument("--limit", type=int, default=0, help="look up at most this many")
    looking.set_defaults(run=songs)
    on_spotify = steps.add_parser("spotify")
    on_spotify.add_argument("--limit", type=int, default=0, help="look up at most this many")
    on_spotify.set_defaults(run=spotify_songs)
    steps.add_parser("pictures").set_defaults(run=pictures)
    steps.add_parser("photos").set_defaults(run=photos)
    steps.add_parser("schools").set_defaults(run=schools)
    steps.add_parser("interns").set_defaults(run=interns)
    steps.add_parser("crew").set_defaults(run=crew)
    placing = steps.add_parser("locations")
    placing.add_argument("--refresh", action="store_true", help="read every page again instead of trusting the cache")
    placing.add_argument("--changed", action="store_true", help="read again only the pages the wiki has a newer revision of")
    placing.set_defaults(run=locations)
    steps.add_parser("build").set_defaults(run=build)
    arguments = parser.parse_args()
    try:
        arguments.run(arguments)
    except (tables.Refusal, wiki.FetchFailed, commons.FetchFailed) as problem:
        raise SystemExit(str(problem))


if __name__ == "__main__":
    main()
