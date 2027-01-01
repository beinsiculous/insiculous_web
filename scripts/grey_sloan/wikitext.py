"""What an episode's wikitext says: its cases, its songs, and which episode it is. No network."""
import re

LINK = re.compile(r"\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]")
TOP_HEADING = re.compile(r"^==[ \t]*([^=\n][^\n]*?)[ \t]*==[ \t]*$", re.MULTILINE)
CASE_HEADING = re.compile(r"^===[ \t]*([^=\n][^\n]*?)[ \t]*===[ \t]*$", re.MULTILINE)
GROUPED_CASE_HEADING = re.compile(r"^====[ \t]*([^=\n][^\n]*?)[ \t]*====[ \t]*$", re.MULTILINE)
FIELD = re.compile(r"^\*\s*'''\s*(.+?)\s*:?\s*'''\s*:?\s*$")
ITEM = re.compile(r"^\*\*+\s*(.*)$")
FIELD_NAMES = {"diagnosis": "diagnoses", "diagnoses": "diagnoses", "doctors": "doctors", "doctor": "doctors",
               "treatment": "treatments", "treatments": "treatments"}
ATTRIBUTES = re.compile(r"^\s*(?:(?:align|style|scope|colspan|rowspan|class|width)\s*=\s*\"[^\"]*\"\s*)+\|")


def page_title(target):
    """A link's target as the wiki titles the page: underscores are spaces, the first letter is a capital."""
    title = " ".join(target.replace("_", " ").split())
    return title[:1].upper() + title[1:]


def plain(text):
    """Wikitext as a reader sees it: no references, tags, link brackets or quote marks."""
    text = re.sub(r"<ref[^>/]*/>|<ref[^>]*>.*?</ref>", "", text, flags=re.DOTALL)
    text = re.sub(r"<[^>]+>", " ", text)
    text = LINK.sub(lambda link: link.group(2) if link.group(2) else link.group(1), text)
    text = re.sub(r"'{2,}", "", text)
    return " ".join(text.split())


def alumni(text):
    """Who a school's or a hospital's page lists under Alumni or Notable Alumni, in its order: each line's person, by
    page title, and what the line says of them after the name ('graduated with an M.D.', 'completed her surgical
    residency'). A line that opens with no link names nobody."""
    listed = section_starting(text, "alumni") or section_starting(text, "notable alumni")
    if listed is None:
        return []
    people = []
    for line in listed.splitlines():
        item = re.match(r"^\*\s*(\[\[[^\]]*\]\])(.*)$", line.strip())
        if not item:
            continue
        said = plain(re.sub(r"\{\{[^{}]*\}\}", "", item.group(2)))
        said = re.sub(r"\s+([.,])", r"\1", said).strip(" ,")
        # The sentence's full stop goes; the one that ends M.D. or Ph.D. is part of the letters.
        if said.endswith(".") and not re.search(r"\.[A-Za-z]{1,2}\.$", said):
            said = said[:-1].rstrip()
        people.append({"name": page_title(LINK.findall(item.group(1))[0][0]), "what": said})
    return people


def year_died(text):
    """The year a character's infobox says they died in, or None: the last year written in its 'died' line."""
    years = re.findall(r"\b(?:19|20)\d\d\b", plain(infobox_field(text, "died")))
    return int(years[-1]) if years else None


def linked_titles(text):
    """Every page the text links to, by title, once each and in the order first linked. A picture, a category
    and a page of another language's wiki are not pages of this one, and their links carry a colon."""
    titles = [page_title(link[0]) for link in LINK.findall(text) if link[0].strip() and ":" not in link[0]]
    return list(dict.fromkeys(titles))


LEFT_HOW = {"quitting": "quit", "fired": "fired", "leaving": "left", "death": "died"}


def intern_classes(text):
    """The classes of interns on the wiki's Internship page, in its order: each third-level heading under
    'Surgical Interns and Their Residents' with the interns listed under it. A bold line is the resident the
    interns under it answered to, and is no intern of that class. An intern's line may end '(until [[episode|quitting]])':
    quitting, fired, leaving or death is how they left and the link is when; 'until re-assigned' is not leaving."""
    listed = section_starting(text, "surgical interns")
    if listed is None:
        return []
    parts = CASE_HEADING.split(listed)
    classes = []
    for index in range(1, len(parts) - 1, 2):
        interns = []
        for line in parts[index + 1].splitlines():
            item = re.match(r"^(\*+)\s*(.*)$", line.strip())
            if not item or "'''" in item.group(2):
                continue
            # A page title can carry brackets of its own, so the name is the whole link where the line opens with one.
            linked = re.match(r"(\[\[[^\]]*\]\])(.*)$", item.group(2))
            who, after = linked.groups() if linked else item.group(2).partition("(")[::2]
            links = LINK.findall(who)
            written = re.sub(r"^Dr\.\s+", "", plain(who))
            if not written or re.search(r"\bunnamed\b|\bunidentified\b", written.lower()):
                continue
            left = None
            until = re.search(r"\buntil\s+(.*)$", after)
            if until:
                ending = LINK.findall(until.group(1))
                how = plain(until.group(1)).rstrip(") ").lower()
                if how in LEFT_HOW:
                    left = {"how": LEFT_HOW[how], "page": page_title(ending[0][0]) if ending and ending[0][0].strip() else None}
            interns.append({"name": page_title(links[0][0]) if links and links[0][0].strip() else None, "written": written, "left": left})
        if interns:
            classes.append({"seasons": plain(parts[index]), "interns": interns})
    return classes


def top_sections(text):
    """The page's == sections ==, by heading."""
    parts = TOP_HEADING.split(text)
    return {parts[index].strip(): parts[index + 1] for index in range(1, len(parts) - 1, 2)}


def section_starting(text, word):
    for heading, body in top_sections(text).items():
        if heading.lower().startswith(word):
            return body
    return None


def credited_doctor(item):
    """One line of a case's Doctors list: who, linked or not, and the role in brackets after the name."""
    links = LINK.findall(item)
    name = page_title(links[0][0]) if links and links[0][0].strip() else None
    after_name = LINK.sub(" ", item, count=1) if name else item
    role = re.findall(r"\(([^()]*)\)", plain(after_name))
    written = plain(LINK.sub(lambda link: link.group(2) or link.group(1), item, count=1) if name else item)
    return {"name": name, "written": re.sub(r"\s*\([^()]*\)\s*$", "", written).strip(),
            "role": " ".join(role[-1].lower().split()) if role else ""}


def medical_notes(text):
    """The cases of an episode page, in the order the wiki lists them. None when the page has no such
    section, which is not the same as a section with no case in it."""
    notes = section_starting(text, "medical notes")
    if notes is None:
        return None
    parts = CASE_HEADING.split(notes)
    blocks = []
    for index in range(1, len(parts) - 1, 2):
        # An episode told in several timelines groups its cases one level down, under a heading for each.
        grouped = GROUPED_CASE_HEADING.split(parts[index + 1])
        if len(grouped) > 1:
            group = plain(parts[index])
            blocks += [(grouped[inner], grouped[inner + 1], group) for inner in range(1, len(grouped) - 1, 2)]
        else:
            blocks.append((parts[index], parts[index + 1], None))
    cases = []
    for heading, body, group in blocks:
        case = {"patient": plain(heading) + (" (%s)" % group if group else ""), "patientLinks": [page_title(link[0]) for link in LINK.findall(heading) if link[0].strip()],
                "diagnoses": [], "doctors": [], "treatments": []}
        field = None
        for line in body.splitlines():
            named = FIELD.match(line.strip())
            item = ITEM.match(line.strip())
            if named:
                field = FIELD_NAMES.get(named.group(1).strip().lower())
            elif item and field:
                content = item.group(1).strip()
                if not plain(content):
                    continue
                case[field].append(credited_doctor(content) if field == "doctors" else plain(content))
            elif line.strip() and not line.strip().startswith("*"):
                field = None
        cases.append(case)
    return cases


def music(text):
    """The songs of an episode page, in the table's order. The Scene column is the wiki's prose and is not read."""
    table = section_starting(text, "music")
    if table is None:
        return []
    songs = []
    for row in re.split(r"^\|-.*$", table, flags=re.MULTILINE)[1:]:
        cells = []
        for line in row.splitlines():
            if line.startswith("|}"):
                break
            if line.startswith("!"):
                cells = None
                break
            if line.startswith("|"):
                cells.extend(re.split(r"\|\|", line[1:]))
            elif cells:
                cells[-1] += "\n" + line
        if not cells or len(cells) < 2:
            continue
        cells = [ATTRIBUTES.sub("", cell) for cell in cells]
        song = first_line(cells[0]).strip("\"“” ")
        performer = first_line(cells[1])
        if song:
            songs.append({"song": song, "performer": performer})
    return songs


def first_line(cell):
    """A table cell's first line with anything on it: a cell may open with an empty one."""
    return next((plain(line) for line in cell.split("\n") if plain(line)), "")


def episode_identity(text):
    """(show tag, season, episode as written) from the page's infobox, or None when it is not an episode page."""
    box = re.search(r"\{\{\s*Episode Season (\d+) \((\w+)\)", text[:500])
    if not box:
        return None
    number = re.search(r"\|\s*episode\s*=\s*([^\n|]+)", text[:800])
    return box.group(2), box.group(1), number.group(1).strip() if number else ""


def infobox_field(text, name):
    """The raw value of one infobox field, or an empty string."""
    found = re.search(r"\|\s*" + re.escape(name) + r"\s*=(.*?)(?=\n\|\s*[\w ]+?\s*=|\n\}\})", text, flags=re.DOTALL)
    return found.group(1).strip() if found else ""


def has_picture(text):
    """Whether a page's infobox shows a picture."""
    return bool(infobox_field(text, "image").strip())


def fate(text):
    """What a person's infobox says became of them: status is 'alive', 'deceased' or None when it says neither,
    and lastSeen the pages it links as their last or only appearance."""
    said = plain(infobox_field(text, "status")).lower()
    status = "deceased" if "deceased" in said else "alive" if "alive" in said else None
    last = infobox_field(text, "last appearance") or infobox_field(text, "only appearance")
    return {"status": status, "lastSeen": [page_title(link[0]) for link in LINK.findall(last) if link[0].strip()]}


CAST_LINE = re.compile(r"^\*+.*?\bas\b(.*)$")
# An infobox's family fields, closest first, each with the word used when the page gives the person no relation of their own.
FAMILY_FIELDS = (("marital", "partner"), ("siblings", "sibling"), ("biosiblings", "sibling"), ("parents", "parent"),
                 ("bioparents", "parent"), ("children", "child"), ("grandparents", "grandparent"),
                 ("grandchildren", "grandchild"), ("other family", "family"))
FAMILY_LINE = re.compile(r"^\*?\s*\[\[([^\]|#]*)[^\]]*\]\](.*)$")


def cast(text):
    """The characters an episode's Cast section says someone appears as, each once, in the page's order."""
    characters = []
    for line in top_sections(text).get("Cast", "").splitlines():
        found = CAST_LINE.match(line.strip())
        for link in LINK.finditer(found.group(1)) if found else ():
            title = page_title(link.group(1))
            if title and title not in characters:
                characters.append(title)
    return characters


def family(text):
    """[{name, relation, kind}] from a character's infobox: 'Derek Shepherd', 'husband', 'partner'. Only a line that
    opens with a link names a person; 'Miscarriage (with [[Derek]])' does not make Derek a child. A person the
    page lists twice keeps the first, closer, mention."""
    relatives = []
    for field, kind in FAMILY_FIELDS:
        for line in infobox_field(text, field).splitlines():
            found = FAMILY_LINE.match(line.strip())
            if not found:
                continue
            name = page_title(found.group(1))
            said = re.search(r"\(([^)]*)\)", plain(found.group(2)))
            if name and name not in [relative["name"] for relative in relatives]:
                relatives.append({"name": name, "relation": said.group(1).strip() if said else kind, "kind": kind})
    return relatives


def positions(text):
    """{"letters": 'M.D., F.A.C.S.', "current": [...], "former": [...]} from a character's infobox: the letters after
    the name, and the jobs the page lists under its Current and Former headings. A page with no headings has only
    current ones."""
    value = re.sub(r"<ref[^>/]*/>|<ref[^>]*>.*?</ref>", "", infobox_field(text, "job"), flags=re.DOTALL)
    held = {"letters": plain(infobox_field(text, "title")), "current": [], "former": []}
    group = "current"
    for piece in re.split(r"<br\s*/?>|\n", value):
        piece = piece.strip().lstrip("*").strip()
        heading = re.match(r"'''\s*(\w+)[^']*'''", piece)
        if heading:
            group = "former" if heading.group(1).lower().startswith("former") else "current"
            piece = piece[heading.end():].strip()
        job = plain(piece)
        if job and job not in held[group]:
            held[group].append(job)
    return held
