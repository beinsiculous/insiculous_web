"""From the mined cases and M's files to what the pages draw. No network and no files: pure functions."""
import collections
import difflib
import re
import unicodedata

from grey_sloan.tables import Refusal, SHOW_NAMES

UNSPECIFIED = "Unspecified"
NOT_DISPLAY_TEXT = {"slug", "wikiTitle", "picture", "key", "episodeKey", "link", "wikiPages", "airDate", "tag"}


def curl(text):
    """A straight apostrophe between letters, curled, as the site's prose has it."""
    return re.sub(r"(?<=\w)'(?=\w)", "’", text)


def curled(value, key=None):
    """Every display string in a structure, curled. Keys that are addresses or identities are left alone."""
    if key in NOT_DISPLAY_TEXT:
        return value
    if isinstance(value, str):
        return curl(value)
    if isinstance(value, list):
        return [curled(item) for item in value]
    if isinstance(value, dict):
        return {name: curled(item, name) for name, item in value.items()}
    return value


def slug_of(title):
    plain = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")


def display_name(title):
    """A wiki page title without the bracketed note the wiki adds to tell two pages apart."""
    return re.sub(r"\s*\([^()]*\)$", "", title)


def episode_title(episode, wiki_pages):
    """The wiki's spelling of the title, which M ruled is the right one; the sheet's where no page is known."""
    if not wiki_pages:
        return episode["title"]
    title = re.sub(r"\s*\((?:Grey's Anatomy|Private Practice|Station 19)\)$", "", wiki_pages[0])
    return re.sub(r",? Part 1$", "", title) if len(wiki_pages) > 1 else title


def television_year(air_date):
    """September to August, as 'YYYY to YYYY'."""
    year, month = int(air_date[:4]), int(air_date[5:7])
    start = year if month >= 9 else year - 1
    return "%d to %d" % (start, start + 1)


def unknown_name(file_name, row, column, name, known):
    near = difflib.get_close_matches(name, known, n=3, cutoff=0.6)
    hint = " Did you mean %s?" % " or ".join(near) if near else ""
    return Refusal("%s, row %d, column %s: '%s' has no profile. A profile goes by the wiki's page title.%s" % (file_name, row, column, name, hint))


def all_cases(episodes, mined, cases_by_hand):
    """Every case in watch order: the wiki's as it lists them, then the ones typed by hand for that episode."""
    by_hand = collections.defaultdict(dict)
    for row in cases_by_hand:
        case = by_hand[row["episode"]["order"]].setdefault(row["patient"], {
            "patient": row["patient"], "patientLinks": [], "diagnoses": [], "treatments": [], "doctors": [], "byHand": True})
        case["doctors"].append({"name": row["doctor"], "written": row["doctor"], "role": "", "department": row["department"]})
    cases = []
    for episode in episodes:
        for case in (mined.get(episode["key"], {}).get("cases") or []):
            cases.append(dict(case, order=episode["order"], byHand=False))
        for case in by_hand[episode["order"]].values():
            cases.append(dict(case, order=episode["order"]))
    return cases


def build(episodes, mined, people, roles, building, schools, connections, patient_notes, cases_by_hand, song_links, apple_links, pictures=None, titles_by_hand=(), patients=None):
    """(episodes for the Anatomy page, doctors for the profiles, about). Raises Refusal."""
    cases = all_cases(episodes, mined, cases_by_hand)
    roles = dict(roles, **{"": ([], False)})  # a doctor the wiki gives no role names no case
    unknown_roles = sorted({doctor["role"] for case in cases for doctor in case["doctors"]} - set(roles))
    if unknown_roles:
        raise Refusal("roles.csv has no row for: %s. Add each with its specialty, or with none, and say whether it names the case"
                      % "; ".join("'%s'" % role for role in unknown_roles))

    departments = {specialty for specialties, _ in roles.values() for specialty in specialties}
    for row in cases_by_hand:
        if row["department"] and row["department"] not in departments:
            raise Refusal("cases-by-hand.csv, row %d, column Department: '%s' is not a department the pages know. Pick one of: %s"
                          % (row["row"], row["department"], ", ".join(sorted(departments))))

    credited = collections.Counter(name for case in cases for name in {doctor["name"] for doctor in case["doctors"] if doctor["name"]})
    for row in cases_by_hand:
        if row["doctor"] not in people and not building.get(row["doctor"]):
            raise Refusal("cases-by-hand.csv, row %d, column Doctor: the wiki credits no case to '%s'. If the name is the wiki's "
                          "page title, add it to building.csv with yes" % (row["row"], row["doctor"]))
    profiled = sorted(name for name in credited
                      if building.get(name, people.get(name, {}).get("worksInBuilding", False)))
    slugs = {}
    for name in profiled:
        slug = slug_of(name)
        if slug in slugs.values():
            raise Refusal("two doctors would share the address /grey-sloan/%s/: '%s' is one of them" % (slug, name))
        slugs[name] = slug

    for case in cases:
        named = sorted({specialty for doctor in case["doctors"] if roles[doctor["role"]][1] for specialty in roles[doctor["role"]][0]}
                       | {doctor["department"] for doctor in case["doctors"] if doctor.get("department")})
        case["specialties"] = named or [UNSPECIFIED]
    by_order = {episode["order"]: episode for episode in episodes}
    titles = {episode["order"]: episode_title(episode, [page["title"] for page in mined.get(episode["key"], {}).get("pages", [])])
              for episode in episodes}

    def where(order):
        return {"episodeKey": by_order[order]["key"], "order": order, "episodeTitle": titles[order]}

    def patient_picture(case):
        """The picture of the first page the case's patient is linked to that has one, or None."""
        return next(((pictures or {})[link] for link in case["patientLinks"] if link in (pictures or {})), None)

    episode_of_page = {page["title"]: episode["order"] for episode in episodes for page in mined.get(episode["key"], {}).get("pages", [])}

    def outcome(case):
        """How the case ended for its patient, as far as the wiki's page for the patient says: lived, died (the
        episode is the last the patient is seen in), or has-died when the page says only that they are dead.
        A later last appearance does not mean the patient outlived the case: the dead come back in dreams and
        flashbacks. None when no page says."""
        for link in case["patientLinks"]:
            fate = (patients or {}).get(link)
            if not fate:
                continue
            if fate["status"] == "alive":
                return "lived"
            return "died" if case["order"] in [episode_of_page.get(title) for title in fate["lastSeen"]] else "has-died"
        return None

    seen_in = collections.defaultdict(set)
    for episode in episodes:
        for character in mined.get(episode["key"], {}).get("cast", []):
            seen_in[character].add(episode["order"])
    for case in cases:
        for link in case["patientLinks"]:
            seen_in[link].add(case["order"])

    def seen_again(case):
        """The later episodes the case's patient is in: in the cast, a patient again, or the last appearance
        their own page names."""
        later = set()
        for link in case["patientLinks"]:
            named = [episode_of_page[title] for title in (patients or {}).get(link, {}).get("lastSeen", []) if title in episode_of_page]
            later |= {order for order in seen_in[link] | set(named) if order > case["order"]}
        return [where(order) for order in sorted(later)]

    doctors = {name: {"slug": slugs[name], "name": display_name(name), "wikiTitle": name, "picture": (pictures or {}).get(name), "role": "", "caseCount": 0,
                      "shows": collections.Counter(), "specialties": collections.Counter(), "firstCase": None,
                      "asPatient": [], "patientNotes": [], "schools": [], "connections": [], "family": [], "episodeCount": 0,
                      "positions": people.get(name, {}).get("positions", {"letters": "", "current": [], "former": []}), "creditedAs": {}, "titlesByHand": []}
               for name in profiled}
    for case in cases:
        tag = by_order[case["order"]]["tag"]
        for name in {doctor["name"] for doctor in case["doctors"]}:
            if name not in doctors:
                continue
            doctor = doctors[name]
            doctor["caseCount"] += 1
            doctor["shows"][SHOW_NAMES[tag]] += 1
            doctor["specialties"].update(case["specialties"])
            credited_as = next(credit["role"] for credit in case["doctors"] if credit["name"] == name)
            doctor["role"] = credited_as or doctor["role"]
            if credited_as:
                doctor["creditedAs"].setdefault(credited_as, dict(where(case["order"]), role=credited_as, count=0))["count"] += 1
            if doctor["firstCase"] is None:
                doctor["firstCase"] = dict(where(case["order"]), patient=case["patient"], specialties=case["specialties"], picture=patient_picture(case),
                                           outcome=outcome(case), seenAgain=seen_again(case),
                                           patientSlug=next((slugs[link] for link in case["patientLinks"] if link in slugs), None))
        for name in set(case["patientLinks"]):
            if name in doctors:
                treated_by = []
                for credit in case["doctors"]:
                    # A doctor the wiki names without a page has only the words it wrote.
                    title = credit["name"] or credit["written"]
                    if title and title != name and title not in [seen["wikiTitle"] for seen in treated_by]:
                        treated_by.append({"wikiTitle": title, "name": display_name(title), "slug": slugs.get(title), "role": credit["role"]})
                doctors[name]["asPatient"].append(dict(where(case["order"]), patient=case["patient"], diagnoses=case["diagnoses"],
                                                       treatments=case["treatments"], doctors=treated_by))

    for row in schools:
        if row["Doctor"] not in doctors:
            raise unknown_name("schools.csv", row["row"], "Doctor", row["Doctor"], profiled)
        doctors[row["Doctor"]]["schools"].append({"school": row["School"], "whatFor": row["What For"]})
    for row in titles_by_hand:
        if row["doctor"] not in doctors:
            raise unknown_name("titles.csv", row["row"], "Doctor", row["doctor"], profiled)
        doctors[row["doctor"]]["titlesByHand"].append(dict(where(row["episode"]["order"]) if row["episode"] else {}, title=row["title"]))
    for row in patient_notes:
        if row["doctor"] not in doctors:
            raise unknown_name("patient-notes.csv", row["row"], "Doctor", row["doctor"], profiled)
        doctors[row["doctor"]]["patientNotes"].append(dict(where(row["episode"]["order"]) if row["episode"] else {}, what=row["what"]))
    for row in connections:
        for column, name in zip(("Doctor", "Other Doctor"), row["doctors"]):
            if name not in doctors:
                raise unknown_name("connections.csv", row["row"], column, name, profiled)
        for name, other in (row["doctors"], row["doctors"][::-1]):
            doctors[name]["connections"].append(dict(where(row["episode"]["order"]) if row["episode"] else {}, kind=row["kind"],
                                                     family=row.get("family", False), count=row["count"],
                                                     note=row["note"], **{"with": {"name": display_name(other), "slug": slugs[other]}}))

    # Family is whoever the wiki's page for a doctor lists, and whoever lists the doctor: a parent's page names a
    # child the child's page may not name back. The doctor's own page gives the relation's word when it has one.
    inverse = {"partner": "partner", "sibling": "sibling", "parent": "child", "child": "parent",
               "grandparent": "grandchild", "grandchild": "grandparent", "family": "family"}
    for name in profiled:
        listed = [dict(relative) for relative in people.get(name, {}).get("family", [])]
        for other in sorted(people):
            for relative in people[other].get("family", []):
                if relative["name"] == name and other != name and other not in [mine["name"] for mine in listed]:
                    listed.append({"name": other, "relation": inverse[relative["kind"]], "kind": inverse[relative["kind"]]})
        doctors[name]["family"] = [{"name": display_name(relative["name"]), "slug": slugs.get(relative["name"]), "relation": relative["relation"],
                                    "close": relative["kind"] in ("partner", "sibling", "parent", "child"),
                                    "child": relative["kind"] == "child"} for relative in listed if relative["name"] != name]

    in_episode = {}
    for episode in episodes:
        present = set(mined.get(episode["key"], {}).get("cast", []))
        in_episode[episode["order"]] = {name for name in present if name in doctors}
    for case in cases:
        in_episode[case["order"]] |= {doctor["name"] for doctor in case["doctors"] if doctor["name"] in doctors}
        in_episode[case["order"]] |= {name for name in case["patientLinks"] if name in doctors}
    for present in in_episode.values():
        for name in present:
            doctors[name]["episodeCount"] += 1

    doctors_out = []
    for name in sorted(profiled, key=lambda name: (-doctors[name]["caseCount"], name)):
        doctor = doctors[name]
        doctor["shows"] = [{"show": show, "count": doctor["shows"][show]} for show in SHOW_NAMES.values() if doctor["shows"][show]]
        doctor["creditedAs"] = list(doctor["creditedAs"].values())
        doctor["specialties"] = [{"specialty": specialty, "count": count}
                                 for specialty, count in sorted(doctor["specialties"].items(), key=lambda item: (-item[1], item[0]))]
        doctors_out.append(doctor)

    cases_of = collections.defaultdict(list)
    for case in cases:
        cases_of[case["order"]].append({
            "patient": case["patient"], "patientDoctors": [slugs[name] for name in case["patientLinks"] if name in slugs],
            "picture": patient_picture(case),
            "diagnoses": case["diagnoses"], "treatments": case["treatments"], "specialties": case["specialties"], "byHand": case["byHand"],
            "doctors": [{"name": display_name(doctor["name"]) if doctor["name"] else doctor["written"], "slug": slugs.get(doctor["name"]),
                         "role": doctor["role"]} for doctor in case["doctors"]]})
    episodes_out = []
    for episode in episodes:
        record = mined.get(episode["key"], {})
        songs = []
        for song in record.get("songs", []):
            link = song_links.get((episode["order"], song["song"].lower())) or apple_links.get(song_key(song))
            songs.append({"song": song["song"], "performer": song["performer"], "link": link})
        episodes_out.append({
            "order": episode["order"], "key": episode["key"], "show": episode["Show"], "tag": episode["tag"], "season": episode["season"],
            "episode": episode["Episode"], "airDate": episode["airDate"], "title": titles[episode["order"]],
            "director": episode["Directed by"], "writer": episode["Written by"], "televisionYear": television_year(episode["airDate"]),
            "wikiPages": [page["title"] for page in record.get("pages", [])], "listsCases": record.get("cases") is not None or bool(cases_of[episode["order"]]),
            "cast": sorted(slugs[name] for name in in_episode[episode["order"]]),
            "cases": cases_of[episode["order"]], "songs": songs})
    last = episodes_out[-1]
    about = {"spoilerThrough": {"key": last["key"], "title": last["title"], "show": last["show"], "airDate": last["airDate"]},
             "episodes": len(episodes_out), "cases": len(cases), "doctors": len(doctors_out),
             "songs": sum(len(episode["songs"]) for episode in episodes_out),
             "songsWithLink": sum(1 for episode in episodes_out for song in episode["songs"] if song["link"])}
    return curled(episodes_out), curled(doctors_out), curled(about)


def song_key(song):
    return "%s | %s" % (song["song"].lower(), song["performer"].lower())
