"""From the mined cases and M's files to what the pages draw. No network and no files: pure functions."""
import collections
import difflib
import re
import unicodedata

from grey_sloan.tables import Refusal, SHOW_NAMES

UNSPECIFIED = "Unspecified"
NOT_DISPLAY_TEXT = {"slug", "wikiTitle", "picture", "photo", "key", "episodeKey", "link", "wikiPages", "airDate", "tag"}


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


CHIEF_RESIDENT = "Chief resident"
SHARED_CHILD = "Shared child"
LEFT = "Left"
# A job the wiki lists that only someone past their residency holds.
PAST_RESIDENT = re.compile(r"attending|fellow|head of|chief of (?!residents?)|director of|chief medical", re.IGNORECASE)

# Only a surgeon has a profile (M): a role or a title with surgery in it, or one of the specialties she counts as
# surgical because they operate. A psychiatrist, an anesthesiologist or a pathologist keeps their cases on the
# episode pages and has no page or dot of their own.
SURGICAL = re.compile(r"surg|gyn|obstetric|urolog|plastic|dermatolog|oncolog|prosthet|\bent\b|otolaryng", re.IGNORECASE)


def build(episodes, mined, people, roles, building, schools, connections, patient_notes, cases_by_hand, song_links, apple_links, photos=None, wiki_pictures=None, drawn=(), spotify_links=None, titles_by_hand=(), patients=None, patients_family=None,
          intern_classes=(), intern_rows=(), schools_mined=None):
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
    said_of = collections.defaultdict(set)
    for case in cases:
        for doctor in case["doctors"]:
            said_of[doctor["name"]].update((doctor["role"], doctor.get("department") or ""))
    for name, person in people.items():
        said_of[name].update(person.get("positions", {}).get("current", []) + person.get("positions", {}).get("former", []))
    for row in titles_by_hand:
        said_of[row["doctor"]].add(row["title"])
    surgeons = sorted(name for name in credited
                      if building.get(name, people.get(name, {}).get("worksInBuilding", False))
                      and any(SURGICAL.search(said) for said in said_of[name]))

    # Family is whoever the wiki's page for someone lists, and whoever lists them: a parent's page names a
    # child the child's page may not name back. Their own page gives the relation's word when it has one, which
    # for a patient is the only place that says "aunt" or "godmother".
    inverse = {"partner": "partner", "sibling": "sibling", "parent": "child", "child": "parent",
               "grandparent": "grandchild", "grandchild": "grandparent", "family": "family"}
    own_page = dict(patients_family or {}, **{name: person.get("family", []) for name, person in people.items()})
    # Whoever is godparent to someone's child is family to the parent too (M: "their Godsister").
    of_a_godparent = {"godmother": "godsister", "godfather": "godbrother"}

    def listed_family(name):
        listed = [dict(relative) for relative in own_page.get(name, [])]
        for other in sorted(people):
            for relative in people[other].get("family", []):
                if relative["name"] == name and other != name and other not in [mine["name"] for mine in listed]:
                    listed.append({"name": other, "relation": inverse[relative["kind"]], "kind": inverse[relative["kind"]]})
        for child in [relative["name"] for relative in listed if relative["kind"] == "child"]:
            for theirs in own_page.get(child, []):
                word = of_a_godparent.get(theirs["relation"].lower())
                if word and theirs["name"] not in [mine["name"] for mine in listed]:
                    listed.append({"name": theirs["name"], "relation": word, "kind": "family"})
        return [relative for relative in listed if relative["name"] != name]

    # Beside the surgeons, two more kinds of people have a profile and no dot on the graph (M): someone of a
    # surgeon's family who was a patient, and any doctor who treated a surgeon or one of those patients.
    was_a_patient = {link for case in cases for link in case["patientLinks"]}
    family_patients = ({relative["name"] for surgeon in surgeons for relative in listed_family(surgeon)} & was_a_patient) - set(surgeons)
    treated = set(surgeons) | family_patients
    # The wiki keeps doctors who are spoken of and never seen on one page, Unseen Staff, which is nobody's profile.
    their_doctors = {doctor["name"] for case in cases if treated & set(case["patientLinks"]) for doctor in case["doctors"]
                     if doctor["name"] and not doctor["name"].startswith("Unseen Staff")} - set(surgeons)
    # A doctor of the building who is no surgeon has a profile too once a surgeon was their doctor (M).
    of_the_building = {name for name in credited if building.get(name, people.get(name, {}).get("worksInBuilding", False))} - set(surgeons)
    their_doctors |= {link for case in cases for link in case["patientLinks"]
                      if link in of_the_building and {doctor["name"] for doctor in case["doctors"]} & set(surgeons)}
    # A surgeon's first patient has a profile as well (M), where the wiki has a page for them.
    first_patients, met = set(), set()
    for case in cases:
        for name in {doctor["name"] for doctor in case["doctors"]} & set(surgeons) - met:
            met.add(name)
            first_patients.update(case["patientLinks"])
    kind_of = dict({name: "patient" for name in family_patients | first_patients}, **{name: "doctor" for name in their_doctors}, **{name: "surgeon" for name in surgeons})
    profiled = sorted(kind_of)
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

    def pictured_patient(case):
        """The first page the case's patient is linked to that has a picture, or None."""
        return next((link for link in case["patientLinks"] if link in pictured), None)

    def patient_picture(case):
        """The picture of the first page the case's patient is linked to that has one, or None."""
        return pictured.get(pictured_patient(case))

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
            if case["order"] in [episode_of_page.get(title) for title in fate["lastSeen"]]:
                return "died"
            # Someone with a page of their own comes back long after (M: "Derek Shepherd died on Penelope's first
            # case"): the case they died on is their last as a patient, aired in the year the wiki says they died.
            last_as_patient = max(other["order"] for other in cases if link in other["patientLinks"])
            died_year = people.get(link, {}).get("diedYear")
            aired = str(by_order[case["order"]].get("airDate") or "")[:4]
            return "died" if died_year and case["order"] == last_as_patient and aired == str(died_year) else "has-died"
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

    # When wiki_pictures is given, a profile's picture is the fan wiki's, and a drawing made for it only where the wiki
    # has none. When it is not, the picture is the drawing where there is one, and otherwise a freely licensed
    # photograph of the actor. The wiki's pictures and the photographs are never mixed. The credit goes with a photograph wherever it is shown, as its licence asks.
    credited = {name: photo for name, photo in (photos or {}).items() if photo.get("picture")} if wiki_pictures is None else {}
    drawings = {name: "/grey-sloan/portraits/%s.png" % slugs[name] for name in profiled if slugs[name] in drawn and name not in (wiki_pictures or {})}
    pictured = dict(wiki_pictures or {name: photo["picture"] for name, photo in credited.items()}, **drawings)

    def photo_credit(name):
        """Who is in the photograph shown for this profile, who took it and under what licence; None when the
        picture is a drawing or there is none."""
        if name in drawings or name not in credited:
            return None
        return dict({key: credited[name][key] for key in ("actor", "author", "licence", "licenceUrl", "source")}, group=bool(credited[name].get("group")))

    doctors = {name: {"slug": slugs[name], "kind": kind_of[name], "name": display_name(name), "wikiTitle": name, "picture": pictured.get(name), "photo": photo_credit(name),
                      "wikiPicture": bool((photos or {}).get(name, {}).get("wikiPicture")),
                      "pictureDrawn": name in drawings, "role": "", "caseCount": 0,
                      "shows": collections.Counter(), "specialties": collections.Counter(), "firstCase": None,
                      "asPatient": [], "patientNotes": [], "schools": [], "connections": [], "family": [], "episodeCount": 0,
                      "positions": people.get(name, {}).get("positions", {"letters": "", "current": [], "former": []}), "creditedAs": {}, "titlesByHand": [],
                      "internClasses": [], "diedYear": people.get(name, {}).get("diedYear")}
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
                                           patientSlugs=list(dict.fromkeys(slugs[link] for link in case["patientLinks"] if link in slugs)))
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

    # A school is where the wiki's page for it lists the doctor among its alumni, then whatever M typed; her row for
    # a school the wiki also has replaces what the wiki says of it.
    for school in sorted(schools_mined or {}):
        for person in schools_mined[school]:
            if person["name"] in doctors:
                doctors[person["name"]]["schools"].append({"school": school, "whatFor": person["what"]})
    for row in schools:
        if row["Doctor"] not in doctors:
            raise unknown_name("schools.csv", row["row"], "Doctor", row["Doctor"], profiled)
        kept = [entry for entry in doctors[row["Doctor"]]["schools"] if entry["school"].lower() != row["School"].lower()]
        doctors[row["Doctor"]]["schools"] = kept + [{"school": row["School"], "whatFor": row["What For"]}]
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

    # Two people the wiki gives the same child are family by that child (M: "Atticus Lincoln is related to Amelia"),
    # as a row of connections.csv of the kind Shared child would make them. A step-child is one parent's alone.
    # It is for two who were never married or engaged (M): a spouse's children are taken as shared.
    wed_or_engaged = {(name, relative["name"]) for name in profiled for relative in listed_family(name)
                      if re.search(r"wife|husband|fianc", relative["relation"], re.IGNORECASE)}
    parents_of = collections.defaultdict(list)
    for name in profiled:
        for relative in listed_family(name):
            if relative["kind"] == "child" and not relative["relation"].lower().startswith("step"):
                parents_of[relative["name"]].append(name)
    children_of = collections.defaultdict(list)
    for child in sorted(parents_of):
        for name in parents_of[child]:
            for other in parents_of[child]:
                # Only between surgeons: the wiki's page for anyone else does not say whom they married.
                if (other != name and name in surgeons and other in surgeons
                        and (name, other) not in wed_or_engaged and (other, name) not in wed_or_engaged):
                    children_of[(name, other)].append(display_name(child))
    for (name, other), children in sorted(children_of.items()):
        if not any(known["kind"] == SHARED_CHILD and known["with"]["slug"] == slugs[other] for known in doctors[name]["connections"]):
            doctors[name]["connections"].append({"kind": SHARED_CHILD, "family": True, "count": None, "note": ", ".join(children),
                                                 "with": {"name": display_name(other), "slug": slugs[other]}})

    # A class of interns is the wiki's list under its seasons, then whoever M put in it; a class only she names
    # comes after the wiki's. What is noted of an intern is noted wherever they are listed: how the wiki says they
    # left, a title of chief resident from the wiki or from M, and M's own notes.
    classes = collections.OrderedDict()
    noted = collections.defaultdict(list)
    put_in_by_hand = set()
    noted_by_hand = set()

    def note(person, said, at=None):
        if said.lower() not in [seen["note"].lower() for seen in noted[person]]:
            noted[person].append(dict(where(at) if at is not None else {}, note=said))

    def enrol(seasons, title, written):
        members = classes.setdefault(seasons, [])
        person = title or written
        if person not in members:
            members.append(person)
        return person

    for listed in intern_classes:
        for intern in listed["interns"]:
            person = enrol(listed["seasons"], intern["name"], intern["written"])
            if intern["left"]:
                how = {"died": "Died", "fired": "Fired", "quit": "Quit"}.get(intern["left"]["how"], LEFT)
                note(person, how, episode_of_page.get(intern["left"]["page"]))
    class_named = {seasons.lower(): seasons for seasons in classes}
    for row in intern_rows:
        if row["doctor"] not in doctors:
            raise unknown_name("intern-classes.csv", row["row"], "Doctor", row["doctor"], profiled)
        if row["class"]:
            seasons = class_named.setdefault(row["class"].lower(), row["class"])
            if row["doctor"] not in classes.get(seasons, []):
                put_in_by_hand.add((seasons, row["doctor"]))
            enrol(seasons, row["doctor"], None)
        elif not any(row["doctor"] in members for members in classes.values()):
            raise Refusal("intern-classes.csv, row %d, column Class: %s is in no class of interns yet, so the note has nowhere to show. "
                          "Write a class: one of %s, or a new one" % (row["row"], row["doctor"], "; ".join(classes) or "your own naming"))
        if row["note"]:
            noted_by_hand.add(row["doctor"])
            note(row["doctor"], row["note"], row["episode"]["order"] if row["episode"] else None)
    for name in profiled:
        held = doctors[name]["positions"]["current"] + doctors[name]["positions"]["former"] + [title["title"] for title in doctors[name]["titlesByHand"]]
        if any(CHIEF_RESIDENT.lower() in title.lower() for title in held):
            note(name, CHIEF_RESIDENT)
    # What became of everyone in a class (M): finished the residency, left it, died, or in limbo. The wiki says how
    # an intern left only while they were an intern, so the rest is read from what it does record: a job past
    # resident is a residency finished, but only in the show's hospital (M), which is someone the wiki also credits
    # on a case there as more than a resident, and otherwise they left to finish elsewhere; a residency held only
    # in the past is one left; the year of death is on the person's own page; and whoever has none of these and is
    # not in the latest season is in limbo. A credit alone is no evidence: the wiki credits an intern as "general
    # surgeon" on a case. What M noted of someone stands alone, so her row is how a wrong reading is put right.
    past_resident_here = {doctor["name"] for case in cases for doctor in case["doctors"]
                          if doctor.get("name") and not re.search(r"resident|intern", doctor["role"], re.IGNORECASE)}
    latest_season = max(int(episode["season"]) for episode in episodes if episode["tag"] == "GA")
    in_latest_season = {order for order, episode in by_order.items() if episode["tag"] == "GA" and int(episode["season"]) == latest_season}
    for person in sorted({member for members in classes.values() for member in members}):
        positions = people.get(person, {}).get("positions", {})
        current, former = positions.get("current", []), positions.get("former", [])
        if person in noted_by_hand:
            continue
        gone = any(seen["note"] in (LEFT, "Fired", "Quit") for seen in noted[person])
        past_resident = any(PAST_RESIDENT.search(title) for title in current + former)
        if past_resident and person in past_resident_here and not gone:
            note(person, "Finished residency")
        elif not gone and (past_resident or (not any(re.search(r"resident|intern", title, re.IGNORECASE) for title in current)
                                             and any(re.search(r"surgical (resident|intern)", title, re.IGNORECASE) for title in former))):
            note(person, LEFT)
        if people.get(person, {}).get("diedYear"):
            note(person, "Died")
        if not [seen for seen in noted[person] if seen["note"] != CHIEF_RESIDENT] and not seen_in[person] & in_latest_season:
            note(person, "In limbo")

    for seasons, members in classes.items():
        shown = {"seasons": seasons, "interns": [{"name": display_name(person), "slug": slugs.get(person), "notes": noted[person],
                                                 "byHand": (seasons, person) in put_in_by_hand} for person in members]}
        for person in members:
            if person in doctors:
                doctors[person]["internClasses"].append(shown)

    # A doctor in one of the wiki's classes of interns trained in the building, which the wiki's pages for its
    # hospitals say of only a few. It is named as it was when the class began: Seattle Grace until the merger in
    # season 6, Seattle Grace Mercy West through season 9, Grey Sloan Memorial since.
    for seasons, members in classes.items():
        began = re.search(r"\d+", seasons)
        if not began:
            continue
        hospital = ("Seattle Grace Hospital" if int(began.group()) < 6 else
                    "Seattle Grace Mercy West Hospital" if int(began.group()) < 10 else "Grey Sloan Memorial Hospital")
        for person in members:
            if person in doctors and (seasons, person) not in put_in_by_hand and not any("residenc" in entry["whatFor"].lower() for entry in doctors[person]["schools"]):
                doctors[person]["schools"].append({"school": hospital, "whatFor": "residency"})

    for name in profiled:
        doctors[name]["family"] = [{"name": display_name(relative["name"]), "slug": slugs.get(relative["name"]), "relation": relative["relation"],
                                    "close": relative["kind"] in ("partner", "sibling", "parent", "child"),
                                    "child": relative["kind"] == "child"} for relative in listed_family(name)]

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
            songs.append({"song": song["song"], "performer": song["performer"], "link": link, "spotifyLink": (spotify_links or {}).get(song_key(song))})
        episodes_out.append({
            "order": episode["order"], "key": episode["key"], "show": episode["Show"], "tag": episode["tag"], "season": episode["season"],
            "episode": episode["Episode"], "airDate": episode["airDate"], "title": titles[episode["order"]],
            "director": episode["Directed by"], "writer": episode["Written by"], "televisionYear": television_year(episode["airDate"]),
            "wikiPages": [page["title"] for page in record.get("pages", [])], "listsCases": record.get("cases") is not None or bool(cases_of[episode["order"]]),
            "cast": sorted(slugs[name] for name in in_episode[episode["order"]]),
            "cases": cases_of[episode["order"]], "songs": songs})
    last = episodes_out[-1]
    about = {"spoilerThrough": {"key": last["key"], "title": last["title"], "show": last["show"], "airDate": last["airDate"]},
             "episodes": len(episodes_out), "cases": len(cases), "doctors": sum(1 for doctor in doctors_out if doctor["kind"] == "surgeon"),
             "songs": sum(len(episode["songs"]) for episode in episodes_out),
             "songsWithLink": sum(1 for episode in episodes_out for song in episode["songs"] if song["link"])}
    return curled(episodes_out), curled(doctors_out), curled(about)



def straight(text):
    """Typed and curled apostrophes alike, so a name M types matches the name as the pages write it."""
    return text.replace("’", "'").replace("‘", "'")


def build_locations(mined_locations, rows, doctors, episodes, mined, wiki_pictures=None):
    """The places for the Locations page, the one with the most people first. A person is in a place when the
    wiki's page for the place links to them, or a row of locations.csv puts them there; only doctors with a
    profile and patients of a case count (M: "connected to patients or doctors"). Takes the doctors and
    episodes that build() made. Raises Refusal."""
    doctors = [doctor for doctor in doctors if doctor["kind"] == "surgeon"]  # the rest are met as patients, if at all
    slug_of_doctor = {doctor["wikiTitle"]: doctor["slug"] for doctor in doctors}
    name_of_doctor = {doctor["wikiTitle"]: doctor["name"] for doctor in doctors}
    by_key = {episode["key"]: episode for episode in episodes}

    def where(episode):
        return {"episodeKey": episode["key"], "order": episode["order"], "episodeTitle": episode["title"]}

    # A patient is known by the wiki page a case links them to, or by the name a case writes; either leads to their first case.
    first_case = {}
    for episode in episodes:
        for case in (mined.get(episode["key"], {}).get("cases") or []):
            for link in case["patientLinks"]:
                first_case.setdefault(link, episode)
        for case in episode["cases"]:
            first_case.setdefault(straight(case["patient"]), episode)

    def person(name):
        """(kind, name shown, slug, first case) of a doctor or a patient, or None for anybody else."""
        if name in slug_of_doctor:
            return ("doctor", name_of_doctor[name], slug_of_doctor[name], None)
        if name in first_case:
            return ("patient", display_name(name), None, where(first_case[name]))
        return None

    places = {}

    def place(title, wiki_title):
        if title not in places:
            places[title] = {"slug": slug_of(title), "name": title, "wikiTitle": wiki_title, "picture": (wiki_pictures or {}).get(wiki_title), "people": {}}
        return places[title]

    def put(location, name, known):
        kind, shown, slug, case_at = known
        return location["people"].setdefault(name, {"name": shown, "kind": kind, "slug": slug, "firstCase": case_at, "seen": []})

    for title in sorted(mined_locations):
        location = place(title, title)
        for link in mined_locations[title]["links"]:
            known = person(link)
            if known:
                put(location, link, known)

    wiki_title_of = {title.lower(): title for title in mined_locations}
    people_known = sorted(set(slug_of_doctor) | set(first_case))
    for row in rows:
        typed = straight(row["location"])
        title = wiki_title_of.get(typed.lower(), typed)
        if title not in mined_locations and title not in places:
            near = difflib.get_close_matches(title, sorted(mined_locations), n=1, cutoff=0.85)
            if near:
                raise Refusal("locations.csv, row %d, column Location: '%s' is nearly the wiki's '%s'. Write it as the wiki does, "
                              "or more differently if it is another place" % (row["row"], row["location"], near[0]))
        name = straight(row["person"])
        known = person(name)
        if not known:
            near = difflib.get_close_matches(name, people_known, n=3, cutoff=0.6)
            raise Refusal("locations.csv, row %d, column Person: '%s' is no doctor with a profile and no patient of a case.%s"
                          % (row["row"], row["person"], " Did you mean %s?" % " or ".join(near) if near else ""))
        seen = dict(where(by_key[row["episode"]["key"]]) if row["episode"] else {}, note=row["note"])
        put(place(title, None), name, known)["seen"].append(seen)

    slugs = {}
    for title, location in places.items():
        if not location["slug"] or location["slug"] in slugs:
            raise Refusal("two places would share the address #%s: '%s' and '%s'" % (location["slug"], title, slugs.get(location["slug"], title)))
        slugs[location["slug"]] = title
        location["people"] = sorted(location["people"].values(), key=lambda one: (one["kind"] != "doctor", one["name"]))
    return curled(sorted(places.values(), key=lambda location: (-len(location["people"]), location["name"])))


def song_key(song):
    return "%s | %s" % (song["song"].lower(), song["performer"].lower())
