"""Reading the files typed by hand: M's episode sheet and the small tables beside it.

Every file is CSV as a spreadsheet saves it, read as utf-8-sig so a byte-order mark, a comma, a quote
or a line break inside a cell arrives as it was typed. A file that cannot be read is refused in one
sentence that names the file, the row and the column.
"""
import csv
import datetime
import os
import re

SHOWS = {"Grey's Anatomy": "GA", "Private Practice": "PP", "Station 19": "S19"}
SHOW_NAMES = {tag: name for name, tag in SHOWS.items()}
YES_NO = {"yes": True, "no": False}


class Refusal(Exception):
    """A row that cannot be taken, said in a sentence M can act on."""


def refuse(path, row, column, why):
    where = os.path.basename(path)
    if row:
        where += ", row %d" % row
    if column:
        where += ", column %s" % column
    raise Refusal("%s: %s." % (where, why))


def read_table(path, columns, optional=False):
    """The file's rows as dictionaries, each with its spreadsheet row number under 'row'. Cells are
    trimmed and wholly blank rows skipped. The header must be exactly the columns named."""
    if optional and not os.path.exists(path):
        return []
    with open(path, encoding="utf-8-sig", newline="") as handle:
        lines = list(csv.reader(handle))
    if not lines:
        refuse(path, 0, None, "the file is empty; its first row must be " + ", ".join(columns))
    header = [cell.strip() for cell in lines[0]]
    while header and not header[-1]:
        header.pop()
    if header != list(columns):
        refuse(path, 1, None, "the first row must be exactly: " + ", ".join(columns))
    rows = []
    for number, line in enumerate(lines[1:], start=2):
        cells = [cell.strip() for cell in line] + [""] * len(columns)
        if not any(cells):
            continue
        row = dict(zip(columns, cells))
        row["row"] = number
        rows.append(row)
    return rows


def need(path, row, column):
    if not row[column]:
        refuse(path, row["row"], column, "this cell is empty")
    return row[column]


# ----- the episode sheet -----

EPISODE_COLUMNS = ("Air Date", "Show", "Season", "Episode", "Title", "Directed by", "Written by")


def episode_numbers(written):
    """An Episode cell as numbers: '7' is [7], and a double episode typed '22 & 23' is [22, 23]."""
    return [int(number) for number in re.findall(r"\d+", written)]


def read_episodes(path):
    """M's sheet, in its row order, which is the watch order. Each episode gets 'order', 'tag',
    'numbers', an ISO 'airDate' and a 'key' such as 'GA 6x24'."""
    episodes, seen = [], {}
    for order, row in enumerate(read_table(path, EPISODE_COLUMNS)):
        for column in EPISODE_COLUMNS:
            need(path, row, column)
        if row["Show"] not in SHOWS:
            refuse(path, row["row"], "Show", "'%s' is not one of %s" % (row["Show"], ", ".join(SHOWS)))
        try:
            air_date = datetime.datetime.strptime(row["Air Date"], "%B %d, %Y").date()
        except ValueError:
            refuse(path, row["row"], "Air Date", "'%s' is not a date written like March 27, 2005" % row["Air Date"])
        numbers = episode_numbers(row["Episode"])
        if not row["Season"].isdigit() or not numbers:
            refuse(path, row["row"], "Season" if not row["Season"].isdigit() else "Episode", "this must be a number")
        tag = SHOWS[row["Show"]]
        for number in numbers:
            identity = (tag, int(row["Season"]), number)
            if identity in seen:
                refuse(path, row["row"], "Episode", "%s season %s episode %d is already on row %d" % (row["Show"], row["Season"], number, seen[identity]))
            seen[identity] = row["row"]
        episodes.append(dict(row, order=order, tag=tag, season=int(row["Season"]), numbers=numbers, airDate=air_date.isoformat(),
                             key="%s %sx%s" % (tag, row["Season"], numbers[0]), title=row["Title"].strip("\"“” ")))
    return episodes


class EpisodeIndex:
    """Finds the episode a typed reference means: 'GA 6x24', 'Grey's Anatomy 6x24' or 'S19 3x1'."""

    def __init__(self, episodes):
        self.by_identity = {(episode["tag"], episode["season"], number): episode for episode in episodes for number in episode["numbers"]}

    def find(self, written):
        match = re.fullmatch(r"(.+?)\s+(\d+)\s*x\s*(\d+)", written.strip(), flags=re.IGNORECASE)
        if not match:
            return None
        tag = SHOWS.get(match.group(1).strip(), match.group(1).strip().upper())
        return self.by_identity.get((tag, int(match.group(2)), int(match.group(3))))


def episode_cell(path, row, column, index, required):
    """The episode a cell names, or None for a blank cell where one is not required."""
    if not row[column]:
        if required:
            refuse(path, row["row"], column, "this cell is empty; write an episode like GA 6x24")
        return None
    episode = index.find(row[column])
    if not episode:
        refuse(path, row["row"], column, "'%s' is not an episode in episodes.csv; write it like GA 6x24, PP 2x3 or S19 1x1" % row[column])
    return episode


# ----- the tables beside it -----

def read_wiki_pages(path):
    """Which wiki page, or two for a double episode, holds each episode. Kept by the miner."""
    pages = {}
    for row in read_table(path, ("Show", "Season", "Episode", "Wiki Page", "Second Wiki Page"), optional=True):
        pages[(row["Show"], row["Season"], row["Episode"])] = [title for title in (row["Wiki Page"], row["Second Wiki Page"]) if title]
    return pages


def write_wiki_pages(path, episodes, pages):
    with open(path + ".tmp", "w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(("Show", "Season", "Episode", "Wiki Page", "Second Wiki Page"))
        for episode in episodes:
            titles = pages.get((episode["Show"], episode["Season"], episode["Episode"]), [])
            if titles:
                writer.writerow((episode["Show"], episode["Season"], episode["Episode"], titles[0], titles[1] if len(titles) > 1 else ""))
    os.replace(path + ".tmp", path)


def read_roles(path):
    """role as the wiki writes it -> (its specialties, whether that doctor's specialties name the case).
    A role that covers two specialties writes both in the one cell, with a semicolon between."""
    roles = {}
    for row in read_table(path, ("Role", "Specialty", "Names The Case")):
        role = need(path, row, "Role").lower()
        if row["Names The Case"].lower() not in YES_NO:
            refuse(path, row["row"], "Names The Case", "write yes or no")
        if role in roles:
            refuse(path, row["row"], "Role", "'%s' is already in this file" % role)
        names_the_case = YES_NO[row["Names The Case"].lower()]
        if names_the_case and not row["Specialty"]:
            refuse(path, row["row"], "Specialty", "a role that names the case needs a specialty")
        roles[role] = ([specialty.strip() for specialty in row["Specialty"].split(";") if specialty.strip()], names_the_case)
    return roles


def read_building(path):
    """doctor -> True or False, M's own answer to whether they worked in the building."""
    answers = {}
    for row in read_table(path, ("Doctor", "Worked In The Building"), optional=True):
        answer = row["Worked In The Building"].lower()
        if answer not in YES_NO:
            refuse(path, row["row"], "Worked In The Building", "write yes or no")
        answers[need(path, row, "Doctor")] = YES_NO[answer]
    return answers


def read_actor_photos(path):
    """actor -> {file, group}: the Commons file M chose for them, for an actor Wikidata gives no picture of, and
    whether it shows others too, when it is shown whole and not cut to the middle."""
    return {need(path, row, "Actor"): {"file": need(path, row, "Commons File"), "group": row["Group"].lower() == "yes"}
            for row in read_table(path, ("Actor", "Commons File", "Group"), optional=True)}


def read_schools(path):
    return [dict(row, Doctor=need(path, row, "Doctor"), School=need(path, row, "School"))
            for row in read_table(path, ("Doctor", "School", "What For"), optional=True)]


def read_connection_kinds(path):
    """kind -> {count: whether a row of that kind carries a count, family: whether the kind makes two people family}."""
    kinds = {}
    for row in read_table(path, ("Kind", "Takes A Count", "Family"), optional=True):
        for column in ("Takes A Count", "Family"):
            if row[column].lower() not in YES_NO:
                refuse(path, row["row"], column, "write yes or no")
        kinds[need(path, row, "Kind")] = {"count": YES_NO[row["Takes A Count"].lower()], "family": YES_NO[row["Family"].lower()]}
    return kinds


def read_connections(path, kinds, index):
    connections, seen = [], {}
    for row in read_table(path, ("Doctor", "Other Doctor", "Kind", "Count", "Episode", "Note"), optional=True):
        first, second, kind = need(path, row, "Doctor"), need(path, row, "Other Doctor"), need(path, row, "Kind")
        if first == second:
            refuse(path, row["row"], "Other Doctor", "a doctor cannot be connected to themselves")
        if kind not in kinds:
            refuse(path, row["row"], "Kind", "'%s' is not a kind in connection-kinds.csv; add it there first, or fix the spelling" % kind)
        count = None
        if kinds[kind]["count"]:
            if not row["Count"].isdigit() or int(row["Count"]) < 1:
                refuse(path, row["row"], "Count", "a %s needs a whole number above zero" % kind)
            count = int(row["Count"])
        elif row["Count"]:
            refuse(path, row["row"], "Count", "a %s takes no count; leave this cell empty" % kind)
        pair = (frozenset((first, second)), kind)
        if pair in seen:
            refuse(path, row["row"], "Kind", "%s and %s are already down as %s on row %d" % (first, second, kind, seen[pair]))
        seen[pair] = row["row"]
        connections.append({"row": row["row"], "doctors": [first, second], "kind": kind, "family": kinds[kind]["family"], "count": count,
                            "episode": episode_cell(path, row, "Episode", index, required=False), "note": row["Note"]})
    return connections


def read_titles(path, index):
    """A title M adds to a doctor's profile that the wiki's page does not list: chief resident, double board certified."""
    return [{"row": row["row"], "doctor": need(path, row, "Doctor"), "title": need(path, row, "Title"),
             "episode": episode_cell(path, row, "Episode", index, required=False)}
            for row in read_table(path, ("Doctor", "Title", "Episode"), optional=True)]


def read_patient_notes(path, index):
    return [{"row": row["row"], "doctor": need(path, row, "Doctor"), "what": need(path, row, "What Happened"),
             "episode": episode_cell(path, row, "Episode", index, required=False)}
            for row in read_table(path, ("Doctor", "Episode", "What Happened"), optional=True)]


def read_cases_by_hand(path, index):
    """Cases the wiki does not list, such as Station 19's: one row for each doctor on a case, with the
    department the doctor worked it for, or none (a firefighter's rescue). M picks a department; the wiki's
    wording of roles is not hers to learn."""
    return [{"row": row["row"], "episode": episode_cell(path, row, "Episode", index, required=True), "patient": need(path, row, "Patient"),
             "doctor": need(path, row, "Doctor"), "department": row["Department"]}
            for row in read_table(path, ("Episode", "Patient", "Doctor", "Department"), optional=True)]


def read_song_links(path, index):
    links = {}
    for row in read_table(path, ("Episode", "Song", "Link"), optional=True):
        episode = episode_cell(path, row, "Episode", index, required=True)
        if not re.match(r"https://\S+$", need(path, row, "Link")):
            refuse(path, row["row"], "Link", "a link starts with https://")
        links[(episode["order"], need(path, row, "Song").lower())] = row["Link"]
    return links


def read_locations(path, index):
    """Who was where, as M saw it: one row for each person in a place, with the episode and a note if wanted.
    A place the wiki has no page for (an operating room by its number, a stairwell) is made by its first row."""
    return [{"row": row["row"], "location": need(path, row, "Location"), "person": need(path, row, "Person"),
             "episode": episode_cell(path, row, "Episode", index, required=False), "note": row["Note"]}
            for row in read_table(path, ("Location", "Person", "Episode", "Note"), optional=True)]


def read_intern_classes(path, index):
    """What M adds to the wiki's classes of interns: a doctor put in a class (the wiki's, by its seasons, or one of
    her own naming), and a note on a doctor such as Chief resident or Left the program, with its episode if wanted.
    A row needs a class or a note, and may have both."""
    rows = []
    for row in read_table(path, ("Doctor", "Class", "Note", "Episode"), optional=True):
        if not row["Class"] and not row["Note"]:
            refuse(path, row["row"], "Class", "write a class to put the doctor in, or a note, or both")
        rows.append({"row": row["row"], "doctor": need(path, row, "Doctor"), "class": row["Class"], "note": row["Note"],
                     "episode": episode_cell(path, row, "Episode", index, required=False)})
    return rows
