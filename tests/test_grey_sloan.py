"""The Grey Sloan data step, on an invented episode page and invented files. No page of the wiki and
no row of M's is copied here: the worked examples the plan promised live in this file alone."""
import os
import tempfile
import unittest

from tests.helpers import REPOSITORY_ROOT  # noqa: F401  (makes scripts/ importable)

from grey_sloan import apple, assemble, spotify, tables, wiki, wikitext

EPISODE_PAGE = """{{Episode Season 3 (GA)
|episode = 4
|image = none.jpg
}}
==Short Summary==
Not read.

==Medical Notes==
===[[Nora Vale]]===
*'''Diagnosis:'''
**Broken wrist
**[[Alzheimer's disease|Alzheimer's]]<ref>said in the hallway</ref>

*'''Doctors:'''
**[[Ada Stone]] ''(neurosurgeon)''
**[[Calliope Reed|Callie]] ''(surgical resident)''
**[[Pete (Season 6)|Pete]] ''(surgical intern)''
**Dr. Warner ''(anesthesiologist)''
**Unnamed nurse

*'''Treatment:'''
**Cast

Nora fell. This sentence is the wiki's prose and is never read.

===[[Ada Stone]] and [[Ben Quill]]===
*'''Diagnosis:'''
**Smoke inhalation

*'''Doctors:'''

*'''Treatment:'''
**Oxygen

===Timeline Two===
====Unnamed Patient====
*'''Doctors:'''
**[[Ben_Quill]] ''(pediatric surgeon, [[general_surgery#notes|acting as a general surgeon]])''

==Music==
{| class="wikitable"
|-
! scope="col"|Song
! scope="col"|Performer
! scope="col"|Scene
|-
|align="center"|"First Light"
|align="center"|[[The Lanterns]]
| style="text-align:left;"|
*Somebody walks in.
|-
| style="text-align:center;"|
"Don't Wait"
| style="text-align:center;"|Mara Finch feat. Oro
|
*Somebody walks out.
|}

==Notes and Trivia==
===Not a case===
"""

EPISODES = '''Air Date,Show,Season,Episode,Title,Directed by,Written by
"October 12, 2006",Grey's Anatomy,3,4,"""What a Day, Really""",Someone,"One & Two"
"October 12, 2006",Private Practice,1,1 & 2,"""Hello""",Someone,Else
"March 1, 2018",Station 19,1,1,"""Stuck""",Someone,Else
'''


def write(directory, name, text, encoding="utf-8"):
    path = os.path.join(directory, name)
    with open(path, "w", encoding=encoding, newline="") as handle:
        handle.write(text)
    return path


class Wikitext(unittest.TestCase):
    def setUp(self):
        self.cases = wikitext.medical_notes(EPISODE_PAGE)

    def test_a_case_is_a_patient_heading_and_nothing_under_another_section_is(self):
        self.assertEqual([case["patient"] for case in self.cases], ["Nora Vale", "Ada Stone and Ben Quill", "Unnamed Patient (Timeline Two)"])

    def test_doctors_carry_the_page_title_and_the_role_whatever_the_link_shows(self):
        doctors = self.cases[0]["doctors"]
        self.assertEqual([doctor["name"] for doctor in doctors], ["Ada Stone", "Calliope Reed", "Pete (Season 6)", None, None])
        self.assertEqual([doctor["role"] for doctor in doctors], ["neurosurgeon", "surgical resident", "surgical intern", "anesthesiologist", ""])
        self.assertEqual(doctors[3]["written"], "Dr. Warner")

    def test_a_role_with_a_link_in_it_and_an_underscored_name(self):
        doctor = self.cases[2]["doctors"][0]
        self.assertEqual((doctor["name"], doctor["role"]), ("Ben Quill", "pediatric surgeon, acting as a general surgeon"))

    def test_diagnoses_and_treatments_are_plain_and_the_prose_is_left_out(self):
        self.assertEqual(self.cases[0]["diagnoses"], ["Broken wrist", "Alzheimer's"])
        self.assertEqual(self.cases[0]["treatments"], ["Cast"])

    def test_a_heading_naming_two_doctors_links_both(self):
        self.assertEqual(self.cases[1]["patientLinks"], ["Ada Stone", "Ben Quill"])
        self.assertEqual(self.cases[1]["doctors"], [])

    def test_no_medical_notes_is_not_the_same_as_none_listed(self):
        self.assertIsNone(wikitext.medical_notes("==Music==\nnothing"))
        self.assertEqual(wikitext.medical_notes("==Medical Notes==\nNone this week.\n==Music==\n"), [])

    def test_songs_in_the_tables_order_with_a_cell_that_opens_on_an_empty_line(self):
        self.assertEqual(wikitext.music(EPISODE_PAGE), [{"song": "First Light", "performer": "The Lanterns"},
                                                        {"song": "Don't Wait", "performer": "Mara Finch feat. Oro"}])

    def test_which_episode_a_page_is(self):
        self.assertEqual(wikitext.episode_identity(EPISODE_PAGE), ("GA", "3", "4"))
        self.assertIsNone(wikitext.episode_identity("{{Attending Infobox\n|name = Ada Stone"))

    def test_an_infobox_field(self):
        box = "{{Attending Infobox\n|name = Ada Stone\n|workplace = [[Seattle Grace Hospital]]<br>[[Elsewhere]]\n|status = Alive\n}}"
        self.assertIn("Seattle Grace", wikitext.infobox_field(box, "workplace"))
        self.assertEqual(wikitext.infobox_field(box, "school"), "")


    def test_the_cast_is_each_character_someone_appears_as(self):
        page = "==Cast==\n===Main Cast===\n*[[An Actor]] as [[Ada Stone|Dr. Ada Stone]]\n*[[Two Actors]] as [[Ben Quill]] and [[Ada Stone]]\n*A note\n==Music==\n*[[Nobody]] as [[Not Cast]]\n"
        self.assertEqual(wikitext.cast(page), ["Ada Stone", "Ben Quill"])
        self.assertEqual(wikitext.cast("==Music==\nnothing"), [])

    def test_family_is_whoever_an_infobox_line_opens_with(self):
        box = "{{Attending Infobox\n|marital = *[[Ben Quill]] † ''(husband)''\n|children = *Miscarriage ''(with [[Ben Quill|Ben]])''\n*[[Cy Quill]]\n|other family = *[[Ben Quill]] ''(cousin)''\n*An uncle\n}}"
        self.assertEqual(wikitext.family(box), [{"name": "Ben Quill", "relation": "husband", "kind": "partner"},
                                                {"name": "Cy Quill", "relation": "child", "kind": "child"}])


    def test_positions_are_the_letters_and_the_jobs_under_current_and_former(self):
        box = "{{Attending Infobox\n|title = M.D., [[Fellow|F.A.C.S.]]\n|job = '''Current''' <br>\n*[[Attending]] [[General Surgery|General Surgeon]]\n*Board Director<br>\n'''Former'''<br>[[Chief of Surgery]]<br>Lab Director<ref>said once</ref>\n|status = Alive\n}}"
        self.assertEqual(wikitext.positions(box), {"letters": "M.D., F.A.C.S.", "current": ["Attending General Surgeon", "Board Director"],
                                                   "former": ["Chief of Surgery", "Lab Director"]})
        self.assertEqual(wikitext.positions("{{Box\n|job = *Head of [[Plastic Surgery]]\n}}"), {"letters": "", "current": ["Head of Plastic Surgery"], "former": []})


class Tables(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.mkdtemp()
        self.episodes = tables.read_episodes(write(self.directory, "episodes.csv", EPISODES))
        self.index = tables.EpisodeIndex(self.episodes)

    def refused(self, call):
        with self.assertRaises(tables.Refusal) as caught:
            call()
        return str(caught.exception)

    def test_the_sheet_keeps_its_order_and_reads_a_comma_a_quote_and_a_double_episode(self):
        self.assertEqual([episode["key"] for episode in self.episodes], ["GA 3x4", "PP 1x1", "S19 1x1"])
        self.assertEqual(self.episodes[0]["title"], "What a Day, Really")
        self.assertEqual(self.episodes[0]["airDate"], "2006-10-12")
        self.assertEqual(self.episodes[1]["numbers"], [1, 2])

    def test_a_file_saved_by_excel_reads_the_same(self):
        path = write(self.directory, "excel.csv", EPISODES.replace("\n", "\r\n"), encoding="utf-8-sig")
        self.assertEqual(len(tables.read_episodes(path)), 3)

    def test_a_show_that_is_not_one_of_the_three_is_refused_with_its_row(self):
        message = self.refused(lambda: tables.read_episodes(write(self.directory, "episodes.csv", EPISODES.replace("Grey's Anatomy", "Greys Anatomy"))))
        self.assertIn("episodes.csv, row 2, column Show", message)

    def test_a_repeated_episode_and_an_unreadable_date_are_refused(self):
        twice = EPISODES + '"March 8, 2018",Station 19,1,1,"""Again""",Someone,Else\n'
        self.assertIn("already on row 4", self.refused(lambda: tables.read_episodes(write(self.directory, "episodes.csv", twice))))
        undated = EPISODES.replace("March 1, 2018", "sometime in March")
        self.assertIn("column Air Date", self.refused(lambda: tables.read_episodes(write(self.directory, "episodes.csv", undated))))

    def test_an_episode_is_found_however_the_show_is_written(self):
        for written in ("GA 3x4", "Grey's Anatomy 3x4", "ga 3x4"):
            self.assertEqual(self.index.find(written)["key"], "GA 3x4")
        self.assertEqual(self.index.find("PP 1x2")["key"], "PP 1x1")
        self.assertIsNone(self.index.find("GA 99x1"))

    def connections(self, rows):
        path = write(self.directory, "connections.csv", "Doctor,Other Doctor,Kind,Count,Episode,Note\n" + rows)
        return tables.read_connections(path, {"Married": {"count": False, "family": True}, "Kissed": {"count": True, "family": False}}, self.index)

    def test_connections_as_typed(self):
        rows = self.connections('Ada Stone,Ben Quill,Married,,GA 3x4,"At the lake, ""quietly"""\nAda Stone,Ben Quill,Kissed,3,,\n')
        self.assertEqual(rows[0]["note"], 'At the lake, "quietly"')
        self.assertEqual(rows[0]["episode"]["key"], "GA 3x4")
        self.assertEqual((rows[1]["count"], rows[1]["episode"]), (3, None))

    def test_connections_refused(self):
        self.assertIn("connected to themselves", self.refused(lambda: self.connections("Ada Stone,Ada Stone,Married,,,\n")))
        self.assertIn("not a kind", self.refused(lambda: self.connections("Ada Stone,Ben Quill,Maried,,,\n")))
        self.assertIn("already down as Married on row 2", self.refused(lambda: self.connections("Ada Stone,Ben Quill,Married,,,\nBen Quill,Ada Stone,Married,,,\n")))
        self.assertIn("whole number above zero", self.refused(lambda: self.connections("Ada Stone,Ben Quill,Kissed,,,\n")))
        self.assertIn("takes no count", self.refused(lambda: self.connections("Ada Stone,Ben Quill,Married,2,,\n")))
        self.assertIn("not an episode in episodes.csv", self.refused(lambda: self.connections("Ada Stone,Ben Quill,Married,,GA 40x1,\n")))

    def test_a_wrong_header_and_a_missing_optional_file(self):
        path = write(self.directory, "schools.csv", "Doctor,College\n")
        self.assertIn("the first row must be exactly: Doctor, School, What For", self.refused(lambda: tables.read_schools(path)))
        self.assertEqual(tables.read_schools(os.path.join(self.directory, "absent.csv")), [])

    def test_roles(self):
        path = write(self.directory, "roles.csv", "Role,Specialty,Names The Case\nNeurosurgeon,Neurosurgery,yes\nsurgical resident,,no\nboth,One; Two,yes\n")
        self.assertEqual(tables.read_roles(path), {"neurosurgeon": (["Neurosurgery"], True), "surgical resident": ([], False), "both": (["One", "Two"], True)})
        path = write(self.directory, "roles.csv", "Role,Specialty,Names The Case\nneurosurgeon,,yes\n")
        self.assertIn("needs a specialty", self.refused(lambda: tables.read_roles(path)))


class Assemble(unittest.TestCase):
    ROLES = {"neurosurgeon": (["Neurosurgery"], True), "surgical resident": ([], False), "surgical intern": ([], False),
             "anesthesiologist": (["Anesthesiology"], True), "pediatric surgeon, acting as a general surgeon": (["General Surgery"], True),
             "paramedic": ([], False)}
    PEOPLE = {"Ada Stone": {"worksInBuilding": True}, "Calliope Reed": {"worksInBuilding": True},
              "Pete (Season 6)": {"worksInBuilding": False}, "Ben Quill": {"worksInBuilding": False}}

    def setUp(self):
        directory = tempfile.mkdtemp()
        self.episodes = tables.read_episodes(write(directory, "episodes.csv", EPISODES))
        self.index = tables.EpisodeIndex(self.episodes)
        self.mined = {"GA 3x4": {"pages": [{"title": "What a Day Really (Grey's Anatomy)", "revid": 1, "fetched": "2026-12-29"}],
                                 "cases": wikitext.medical_notes(EPISODE_PAGE), "songs": wikitext.music(EPISODE_PAGE)}}

    def build(self, **changes):
        inputs = dict(roles=self.ROLES, building={"Ben Quill": True}, schools=[], connections=[], patient_notes=[], cases_by_hand=[],
                      song_links={}, apple_links={"first light | the lanterns": "https://music.apple.com/first"})
        inputs.update(changes)
        return assemble.build(self.episodes, self.mined, self.PEOPLE, **inputs)

    PHOTO = {"actor": "An Actor", "file": "An Actor 2020.jpg", "picture": "https://upload.example/thumb/a/ab/An_Actor_2020.jpg/330px-An_Actor_2020.jpg",
             "author": "A Photographer", "licence": "CC BY-SA 4.0", "licenceUrl": "https://creativecommons.org/licenses/by-sa/4.0", "source": "https://commons.example/File:An_Actor_2020.jpg"}

    def test_a_doctor_carries_the_actors_photograph_with_its_credit_or_none(self):
        _, doctors, _ = self.build(photos={"Ada Stone": self.PHOTO, "Ben Quill": {"actor": "Nobody Pictured"}})
        self.assertEqual([doctor["picture"] for doctor in doctors], [self.PHOTO["picture"], None, None, None])
        self.assertEqual(doctors[0]["photo"], dict({key: self.PHOTO[key] for key in ("actor", "author", "licence", "licenceUrl", "source")}, group=False))
        _, doctors, _ = self.build(photos={"Ada Stone": dict(self.PHOTO, group=True)})
        self.assertTrue(doctors[0]["photo"]["group"])
        _, doctors, _ = self.build(photos={"Ada Stone": self.PHOTO, "Ben Quill": {"actor": "Nobody Pictured"}})
        self.assertEqual([doctor["photo"] for doctor in doctors[1:]], [None, None, None])

    def test_the_wikis_pictures_are_shown_alone_and_a_drawing_only_where_it_has_none(self):
        wiki_address = "https://wiki.example/images/a/ada.jpg/revision/latest?cb=1"
        shown = lambda doctors: [(doctor["picture"], doctor["photo"]) for doctor in doctors[:2]]
        photos = {"Ada Stone": self.PHOTO, "Ben Quill": self.PHOTO}
        _, doctors, _ = self.build(photos=photos, wiki_pictures={"Ada Stone": wiki_address})
        self.assertEqual(shown(doctors), [(wiki_address, None), (None, None)])
        _, doctors, _ = self.build(photos=photos, wiki_pictures={"Ada Stone": wiki_address}, drawn={"ada-stone", "ben-quill"})
        self.assertEqual(shown(doctors), [(wiki_address, None), ("/grey-sloan/portraits/ben-quill.png", None)])
        self.assertEqual([doctor["pictureDrawn"] for doctor in doctors[:2]], [False, True])
        _, doctors, _ = self.build(photos=photos, wiki_pictures={})
        self.assertEqual(shown(doctors), [(None, None), (None, None)])

    def test_a_profile_says_when_the_wikis_page_has_a_picture(self):
        _, doctors, _ = self.build(photos={"Ada Stone": {"wikiPicture": True}, "Ben Quill": {"actor": "Nobody Pictured", "wikiPicture": False}})
        self.assertEqual([doctor["wikiPicture"] for doctor in doctors], [True, False, False, False])
        self.assertTrue(wikitext.has_picture("{{Character Infobox\n|image = Ada.jpg\n|name = Ada Stone\n}}"))
        self.assertFalse(wikitext.has_picture("{{Character Infobox\n|image = \n|name = Ada Stone\n}}"))

    def test_a_drawing_made_for_a_profile_is_its_picture_and_carries_no_photographers_credit(self):
        _, doctors, _ = self.build(photos={"Ada Stone": self.PHOTO}, drawn={"ada-stone"})
        self.assertEqual((doctors[0]["picture"], doctors[0]["pictureDrawn"], doctors[0]["photo"]), ("/grey-sloan/portraits/ada-stone.png", True, None))
        self.assertEqual({doctor["pictureDrawn"] for doctor in doctors[1:]}, {False})

    def test_family_reads_both_ways_and_an_episode_holds_its_cast_and_its_credited(self):
        self.mined["GA 3x4"]["cast"] = ["Ben Quill", "Someone With No Profile"]
        people = dict(self.PEOPLE, **{"Ada Stone": {"worksInBuilding": True, "family": [
            {"name": "Ben Quill", "relation": "son", "kind": "child"}, {"name": "Cy Quill", "relation": "grandson", "kind": "grandchild"}]}})
        episodes, doctors, _ = assemble.build(self.episodes, self.mined, people, roles=self.ROLES, building={"Ben Quill": True}, schools=[],
                                              connections=[], patient_notes=[], cases_by_hand=[], song_links={}, apple_links={})
        family = {doctor["wikiTitle"]: [(relative["name"], relative["slug"], relative["relation"]) for relative in doctor["family"]] for doctor in doctors}
        self.assertEqual(family["Ada Stone"], [("Ben Quill", "ben-quill", "son"), ("Cy Quill", None, "grandson")])
        self.assertEqual(family["Ben Quill"], [("Ada Stone", "ada-stone", "parent")])
        self.assertIn("ben-quill", episodes[0]["cast"])
        self.assertIn("ada-stone", episodes[0]["cast"])
        self.assertEqual({doctor["wikiTitle"]: doctor["episodeCount"] for doctor in doctors}["Ben Quill"], 1)

    def test_a_patients_own_page_words_their_family_and_a_childs_godparent_is_family_to_the_parent(self):
        case = {"patient": "Dee Stone", "patientLinks": ["Dee Stone"], "diagnoses": [], "treatments": [], "doctors": [{"name": "Ben Quill", "written": "Ben Quill", "role": "anesthesiologist"}]}
        self.mined["GA 3x4"]["cases"].append(case)
        people = dict(self.PEOPLE, **{"Ada Stone": {"worksInBuilding": True, "family": [{"name": "Dee Stone", "relation": "daughter", "kind": "child"}]},
                                      "Calliope Reed": {"worksInBuilding": True, "family": [{"name": "Dee Stone", "relation": "niece", "kind": "family"}]}})
        _, doctors, _ = self.build_with(people, patients_family={"Dee Stone": [{"name": "Ada Stone", "relation": "parent", "kind": "parent"},
                                                                               {"name": "Calliope Reed", "relation": "aunt", "kind": "family"},
                                                                               {"name": "Ben Quill", "relation": "godfather", "kind": "family"}]})
        family = {doctor["wikiTitle"]: [(relative["name"], relative["relation"]) for relative in doctor["family"]] for doctor in doctors}
        self.assertEqual(family["Dee Stone"], [("Ada Stone", "parent"), ("Calliope Reed", "aunt"), ("Ben Quill", "godfather")])
        self.assertEqual(family["Ada Stone"], [("Dee Stone", "daughter"), ("Ben Quill", "godbrother")])
        self.assertEqual(family["Ben Quill"], [])

    def build_with(self, people, **changes):
        inputs = dict(roles=self.ROLES, building={"Ben Quill": True}, schools=[], connections=[], patient_notes=[], cases_by_hand=[], song_links={}, apple_links={})
        inputs.update(changes)
        return assemble.build(self.episodes, self.mined, people, **inputs)

    def test_a_surgeons_family_patient_and_whoever_treated_them_have_a_profile_of_their_own_kind(self):
        case = lambda patient, links, doctor: {"patient": patient, "patientLinks": links, "diagnoses": [], "treatments": [],
                                               "doctors": [{"name": doctor, "written": doctor, "role": "anesthesiologist"}]}
        self.mined["GA 3x4"]["cases"] += [case("Dee Stone", ["Dee Stone"], "Eli Marsh"), case("Dee Stone", ["Dee Stone"], "Unseen Staff (Somewhere)"),
                                          case("A stranger", [], "Fay Lind"), case("A stranger", [], "Gil Roe"), case("Gil Roe", ["Gil Roe"], "Ada Stone")]
        people = dict(self.PEOPLE, **{"Ada Stone": {"worksInBuilding": True, "family": [{"name": "Dee Stone", "relation": "daughter", "kind": "child"}]},
                                      "Eli Marsh": {"worksInBuilding": False}, "Fay Lind": {"worksInBuilding": True}, "Gil Roe": {"worksInBuilding": True}})
        _, doctors, _ = assemble.build(self.episodes, self.mined, people, roles=self.ROLES, building={"Ben Quill": True}, schools=[],
                                       connections=[], patient_notes=[], cases_by_hand=[], song_links={}, apple_links={})
        profile = {doctor["wikiTitle"]: doctor for doctor in doctors}
        self.assertEqual({name: doctor["kind"] for name, doctor in profile.items()},
                         {"Ada Stone": "surgeon", "Ben Quill": "surgeon", "Calliope Reed": "surgeon", "Dee Stone": "patient", "Eli Marsh": "doctor", "Gil Roe": "doctor", "Nora Vale": "patient"})
        self.assertEqual([(relative["name"], relative["slug"], relative["relation"]) for relative in profile["Dee Stone"]["family"]], [("Ada Stone", "ada-stone", "parent")])
        self.assertEqual((profile["Dee Stone"]["caseCount"], profile["Dee Stone"]["firstCase"]), (0, None))
        self.assertEqual([(doctor["name"], doctor["slug"]) for entry in profile["Dee Stone"]["asPatient"] for doctor in entry["doctors"]],
                         [("Eli Marsh", "eli-marsh"), ("Unseen Staff", None)])
        self.assertEqual(profile["Eli Marsh"]["caseCount"], 1)

    def test_two_who_have_the_same_child_are_family_by_it_and_a_step_child_is_one_parents_alone(self):
        people = dict(self.PEOPLE, **{
            "Ada Stone": {"worksInBuilding": True, "family": [{"name": "Kit Stone", "relation": "child", "kind": "child"}, {"name": "Lu Reed", "relation": "step-daughter", "kind": "child"}]},
            "Ben Quill": {"worksInBuilding": False, "family": [{"name": "Kit Stone", "relation": "son", "kind": "child"}]},
            "Calliope Reed": {"worksInBuilding": True, "family": [{"name": "Lu Reed", "relation": "child", "kind": "child"}]}})
        _, doctors, _ = assemble.build(self.episodes, self.mined, people, roles=self.ROLES, building={"Ben Quill": True}, schools=[],
                                       connections=[], patient_notes=[], cases_by_hand=[], song_links={}, apple_links={})
        tied = {doctor["wikiTitle"]: [(connection["kind"], connection["family"], connection["with"]["slug"]) for connection in doctor["connections"]] for doctor in doctors}
        self.assertEqual(tied["Ada Stone"], [("Shared child", True, "ben-quill")])
        self.assertEqual(tied["Ben Quill"], [("Shared child", True, "ada-stone")])
        self.assertEqual(tied["Calliope Reed"], [])

    def test_a_profile_is_for_a_credited_doctor_of_the_building_and_ms_answer_wins(self):
        _, doctors, about = self.build()
        self.assertEqual([(doctor["wikiTitle"], doctor["kind"]) for doctor in doctors],
                         [("Ada Stone", "surgeon"), ("Ben Quill", "surgeon"), ("Calliope Reed", "surgeon"), ("Nora Vale", "patient")])
        self.assertEqual(about["doctors"], 3)
        _, doctors, _ = self.build(building={"Ada Stone": False})
        self.assertEqual([doctor["wikiTitle"] for doctor in doctors if doctor["kind"] == "surgeon"], ["Calliope Reed"])

    def test_a_cases_specialty_comes_from_who_names_it_and_the_resident_worked_that_case(self):
        episodes, doctors, _ = self.build()
        self.assertEqual([case["specialties"] for case in episodes[0]["cases"]], [["Anesthesiology", "Neurosurgery"], ["Unspecified"], ["General Surgery"]])
        resident = next(doctor for doctor in doctors if doctor["wikiTitle"] == "Calliope Reed")
        self.assertEqual(resident["caseCount"], 1)
        self.assertEqual(resident["specialties"], [{"specialty": "Anesthesiology", "count": 1}, {"specialty": "Neurosurgery", "count": 1}])
        self.assertEqual(resident["firstCase"]["patient"], "Nora Vale")
        self.assertEqual(resident["firstCase"]["episodeKey"], "GA 3x4")
        self.assertEqual(resident["role"], "surgical resident")

    def test_a_doctor_as_the_patient_is_on_their_profile_and_linked_from_the_case(self):
        episodes, doctors, _ = self.build()
        ada = next(doctor for doctor in doctors if doctor["wikiTitle"] == "Ada Stone")
        self.assertEqual([(entry["patient"], entry["diagnoses"]) for entry in ada["asPatient"]], [("Ada Stone and Ben Quill", ["Smoke inhalation"])])
        self.assertEqual(episodes[0]["cases"][1]["patientDoctors"], ["ada-stone", "ben-quill"])

    def test_the_title_is_the_wikis_the_year_is_a_television_year_and_apostrophes_are_curled(self):
        episodes, _, about = self.build()
        self.assertEqual(episodes[0]["title"], "What a Day Really")
        self.assertEqual(episodes[1]["title"], "Hello")
        self.assertEqual([episode["televisionYear"] for episode in episodes], ["2006 to 2007", "2006 to 2007", "2017 to 2018"])
        self.assertEqual(episodes[0]["cases"][0]["diagnoses"][1], "Alzheimer’s")
        self.assertEqual(episodes[0]["songs"][1]["song"], "Don’t Wait")
        self.assertEqual(about["spoilerThrough"]["key"], "S19 1x1")

    def test_a_song_link_is_ms_before_apples_and_absent_otherwise(self):
        episodes, _, _ = self.build()
        self.assertEqual([song["link"] for song in episodes[0]["songs"]], ["https://music.apple.com/first", None])
        episodes, _, _ = self.build(song_links={(0, "first light"): "https://example.org/mine"})
        self.assertEqual(episodes[0]["songs"][0]["link"], "https://example.org/mine")

    def test_a_song_has_its_spotify_link_beside_and_none_when_none_was_found(self):
        episodes, _, _ = self.build(spotify_links={"first light | the lanterns": "https://open.spotify.com/track/first"})
        self.assertEqual([song["spotifyLink"] for song in episodes[0]["songs"]], ["https://open.spotify.com/track/first", None])

    def test_a_case_typed_by_hand_counts_like_a_mined_one(self):
        by_hand = [{"row": 2, "episode": self.index.find("S19 1x1"), "patient": "A firefighter", "doctor": "Ben Quill", "department": ""},
                   {"row": 3, "episode": self.index.find("S19 1x1"), "patient": "A firefighter", "doctor": "Ada Stone", "department": "Neurosurgery"}]
        episodes, doctors, about = self.build(cases_by_hand=by_hand)
        self.assertEqual(about["cases"], 4)
        self.assertEqual(episodes[2]["cases"][0]["specialties"], ["Neurosurgery"])
        ben = next(doctor for doctor in doctors if doctor["wikiTitle"] == "Ben Quill")
        self.assertEqual(ben["shows"], [{"show": "Grey’s Anatomy", "count": 1}, {"show": "Station 19", "count": 1}])

    def test_a_department_the_pages_do_not_know_is_refused_with_the_ones_they_do(self):
        by_hand = [{"row": 2, "episode": self.index.find("S19 1x1"), "patient": "A firefighter", "doctor": "Ada Stone", "department": "Cardiology"}]
        with self.assertRaises(tables.Refusal) as caught:
            self.build(cases_by_hand=by_hand)
        self.assertIn("row 2, column Department: 'Cardiology' is not a department the pages know. Pick one of: Anesthesiology, General Surgery, Neurosurgery", str(caught.exception))

    def test_a_title_typed_by_hand_lands_on_the_profile_with_its_episode(self):
        _, doctors, _ = self.build(titles_by_hand=[{"row": 2, "doctor": "Ada Stone", "title": "Chief resident", "episode": self.index.find("GA 3x4")}])
        ada = next(doctor for doctor in doctors if doctor["wikiTitle"] == "Ada Stone")
        self.assertEqual([(held["title"], held["episodeKey"]) for held in ada["titlesByHand"]], [("Chief resident", "GA 3x4")])
        with self.assertRaises(tables.Refusal) as caught:
            self.build(titles_by_hand=[{"row": 7, "doctor": "Ada Stones", "title": "Chief", "episode": None}])
        self.assertIn("titles.csv, row 7, column Doctor", str(caught.exception))

    def test_a_time_as_a_patient_names_the_doctors_on_that_case_and_never_the_patient(self):
        _, doctors, _ = self.build()
        for doctor in doctors:
            for entry in doctor["asPatient"]:
                self.assertNotIn(doctor["wikiTitle"], [treating["wikiTitle"] for treating in entry["doctors"]])
                self.assertEqual(len(entry["doctors"]), len({treating["wikiTitle"] for treating in entry["doctors"]}))

    def test_a_role_the_table_does_not_know_stops_the_build(self):
        with self.assertRaises(tables.Refusal) as caught:
            self.build(roles={"neurosurgeon": (["Neurosurgery"], True)})
        self.assertIn("'surgical intern'", str(caught.exception))

    def test_a_connection_is_drawn_on_both_profiles_from_one_row(self):
        row = {"row": 2, "doctors": ["Ada Stone", "Ben Quill"], "kind": "Married", "count": None, "episode": None, "note": ""}
        _, doctors, _ = self.build(connections=[row])
        drawn = {doctor["wikiTitle"]: [connection["with"]["slug"] for connection in doctor["connections"]] for doctor in doctors}
        self.assertEqual(drawn, {"Ada Stone": ["ben-quill"], "Ben Quill": ["ada-stone"], "Calliope Reed": [], "Nora Vale": []})

    def test_a_name_with_no_profile_is_refused_with_the_row_and_a_guess(self):
        with self.assertRaises(tables.Refusal) as caught:
            self.build(schools=[{"row": 5, "Doctor": "Ada Stones", "School": "Somewhere", "What For": ""}])
        self.assertIn("schools.csv, row 5, column Doctor", str(caught.exception))
        self.assertIn("Did you mean Ada Stone?", str(caught.exception))


INTERNSHIP_PAGE = """==Surgical Interns and Their Residents==
Listed by season.

===Season 3===
*'''[[Ada Stone|Dr. Ada Stone]]'''
**[[Calliope Reed|Dr. Calliope Reed]]
**[[Pete (Season 6)|Pete]] (until [[What a Day Really (Grey's Anatomy)|quitting]])
**[[Ben Quill|Dr. Ben Quill]] (until [[Elsewhere|re-assigned]] to Ada)
**Unnamed male intern

===Season 4===
*[[Ben_Quill|Dr. Ben Quill]] (from [[Somewhere|joining]] until [[Elsewhere|death]])
*Jensen
*2 unidentified interns

==Notes and Trivia==
===Not a class===
*Somebody
"""


class InternClasses(unittest.TestCase):
    def setUp(self):
        self.fixture = Assemble()
        self.fixture.setUp()
        self.classes = wikitext.intern_classes(INTERNSHIP_PAGE)

    def build(self, text=""):
        rows = tables.read_intern_classes(write(tempfile.mkdtemp(), "intern-classes.csv", "Doctor,Class,Note,Episode\n" + text), self.fixture.index)
        _, doctors, _ = self.fixture.build(intern_classes=self.classes, intern_rows=rows)
        return {doctor["name"]: doctor["internClasses"] for doctor in doctors}

    def test_a_class_is_a_heading_with_its_interns_and_never_their_resident_or_an_unnamed_one(self):
        self.assertEqual([(listed["seasons"], [intern["name"] or intern["written"] for intern in listed["interns"]]) for listed in self.classes],
                         [("Season 3", ["Calliope Reed", "Pete (Season 6)", "Ben Quill"]), ("Season 4", ["Ben Quill", "Jensen"])])

    def test_how_an_intern_left_is_read_and_a_reassignment_is_not_leaving(self):
        left = {(intern["name"], listed["seasons"]): intern["left"] for listed in self.classes for intern in listed["interns"]}
        self.assertEqual(left[("Pete (Season 6)", "Season 3")], {"how": "quit", "page": "What a Day Really (Grey's Anatomy)"})
        self.assertIsNone(left[("Ben Quill", "Season 3")])
        self.assertEqual(left[("Ben Quill", "Season 4")], {"how": "died", "page": "Elsewhere"})

    def test_a_profile_lists_each_class_the_doctor_was_in_with_everyone_in_it_and_what_is_noted(self):
        classes = self.build()
        self.assertEqual([listed["seasons"] for listed in classes["Ben Quill"]], ["Season 3", "Season 4"])
        self.assertEqual(classes["Ada Stone"], [])
        pete = classes["Calliope Reed"][0]["interns"][1]
        self.assertEqual((pete["name"], pete["slug"]), ("Pete", None))
        self.assertEqual(pete["notes"], [{"note": "Quit", "episodeKey": "GA 3x4", "order": 0, "episodeTitle": "What a Day Really"}])
        self.assertEqual(classes["Ben Quill"][0]["interns"][2]["notes"], [{"note": "Died"}])

    def test_ms_rows_note_a_doctor_put_one_in_a_class_and_make_a_class_of_her_own(self):
        classes = self.build("Calliope Reed,,Chief resident,GA 3x4\nAda Stone,season 3,,\nAda Stone,Mercy West,Left the program,\n")
        self.assertEqual([listed["seasons"] for listed in classes["Ada Stone"]], ["Season 3", "Mercy West"])
        self.assertEqual(classes["Ada Stone"][0]["interns"][0]["notes"][0]["note"], "Chief resident")
        self.assertEqual(classes["Ada Stone"][1]["interns"], [{"name": "Ada Stone", "slug": "ada-stone", "byHand": True, "notes": [{"note": "Left the program"}]}])
        self.assertEqual([intern["byHand"] for intern in classes["Ada Stone"][0]["interns"]], [False, False, False, True])

    def test_a_doctor_of_the_wikis_class_trained_in_the_building_unless_the_wiki_names_a_residency(self):
        mined = {"Elsewhere General": [{"name": "Ben Quill", "what": "completed his surgical residency"}]}
        rows = tables.read_intern_classes(write(tempfile.mkdtemp(), "intern-classes.csv", "Doctor,Class,Note,Episode\nAda Stone,Season 3,,\n"), self.fixture.index)
        _, doctors, _ = self.fixture.build(intern_classes=self.classes, intern_rows=rows, schools_mined=mined)
        schools = {doctor["name"]: doctor["schools"] for doctor in doctors}
        self.assertEqual(schools["Calliope Reed"], [{"school": "Seattle Grace Hospital", "whatFor": "residency"}])
        self.assertEqual(schools["Ben Quill"], [{"school": "Elsewhere General", "whatFor": "completed his surgical residency"}])
        self.assertEqual(schools["Ada Stone"], [])

    def test_only_a_surgeon_has_a_profile(self):
        surgical = lambda said: bool(assemble.SURGICAL.search(said))
        for said in ("surgical intern", "Attending General Surgeon", "ob/gyn resident", "Attending Gynecological Surgeon", "urologist",
                     "plastic surgeon", "dermatology resident", "ent", "ENT", "oncology resident", "prosthetist"):
            self.assertTrue(surgical(said), said)
        for said in ("psychiatrist", "anesthesiologist", "pathologist", "nephrologist", "er resident", "ER Attending", "patient", "resident", ""):
            self.assertFalse(surgical(said), said)

    def test_a_title_of_chief_resident_is_noted_in_the_class(self):
        titled = tables.read_titles(write(tempfile.mkdtemp(), "titles.csv", "Doctor,Title,Episode\nCalliope Reed,Co-chief resident,\n"), self.fixture.index)
        _, doctors, _ = self.fixture.build(intern_classes=self.classes, titles_by_hand=titled)
        reed = next(doctor for doctor in doctors if doctor["name"] == "Calliope Reed")
        self.assertEqual(reed["internClasses"][0]["interns"][0]["notes"], [{"note": "Chief resident"}, {"note": "In limbo"}])

    def test_what_became_of_an_intern_is_read_from_the_wikis_jobs_and_ms_note_stands_alone(self):
        self.fixture.PEOPLE = {"Ada Stone": {"worksInBuilding": True, "positions": {"current": [], "former": ["Surgical Resident"]}},
                               "Calliope Reed": {"worksInBuilding": True, "diedYear": 2012, "positions": {"current": ["Attending General Surgeon"], "former": ["Chief of Residents"]}},
                               "Pete (Season 6)": {"worksInBuilding": False}, "Ben Quill": {"worksInBuilding": False}}
        noted = lambda classes: {intern["name"]: [seen["note"] for seen in intern["notes"]] for intern in classes["Calliope Reed"][0]["interns"]}
        self.assertEqual(noted(self.build("Ada Stone,Season 3,,\n")),
                         {"Calliope Reed": ["Left", "Died"], "Pete": ["Quit"], "Ben Quill": ["Died"], "Ada Stone": ["Left"]})
        self.assertEqual(noted(self.build("Ada Stone,Season 3,Transferred,\n"))["Ada Stone"], ["Transferred"])

    def test_a_note_on_a_doctor_in_no_class_and_an_empty_row_are_refused(self):
        with self.assertRaisesRegex(tables.Refusal, r"intern-classes.csv, row 2, column Class: Ada Stone is in no class of interns yet"):
            self.build("Ada Stone,,Chief resident,\n")
        with self.assertRaisesRegex(tables.Refusal, r"row 2, column Class: write a class"):
            self.build("Ada Stone,,,\n")


class ActorNamed(unittest.TestCase):
    """Who the wiki's page for a character says plays them."""

    def test_the_first_actor_linked_is_the_one_and_an_empty_line_names_nobody(self):
        from grey_sloan import commons
        self.assertEqual(commons.actor_named("{{Character\n|portrayed by = *[[An Actor]] ''(adult)''\n*[[A Child]] ''(child)''\n}}"), "An Actor")
        self.assertEqual(commons.actor_named("|actor = Plain Name (season 2)\n"), "Plain Name")
        self.assertIsNone(commons.actor_named("|portrayed by = }}\n"))
        self.assertIsNone(commons.actor_named("|status = Alive\n"))

    def test_a_photographer_is_given_in_words_alone(self):
        from grey_sloan import commons
        self.assertEqual(commons.plain_text('<a href="//example.org/A">A. Photographer</a>\n from  Somewhere'), "A. Photographer from Somewhere")


class Locations(unittest.TestCase):
    """Places, from the wiki's pages and M's rows, on the invented episode of Assemble."""

    WIKI = {"Stone's House": {"revid": 1, "links": ["Ada Stone", "Nora Vale", "A Writer", "Seattle"]},
            "Seattle": {"revid": 2, "links": []}}

    def setUp(self):
        fixture = Assemble()
        fixture.setUp()
        self.episodes, self.doctors, _ = fixture.build()
        self.mined, self.index = fixture.mined, fixture.index

    def rows(self, text):
        return tables.read_locations(write(tempfile.mkdtemp(), "locations.csv", "Location,Person,Episode,Note\n" + text), self.index)

    def test_a_place_carries_the_wikis_picture_only_when_those_are_shown(self):
        address = "https://wiki.example/images/house.jpg/revision/latest?cb=1"
        placed = lambda pictures: {place["wikiTitle"]: place["picture"] for place in assemble.build_locations(
            self.WIKI, self.rows(""), self.doctors, self.episodes, self.mined, pictures)}
        self.assertEqual(placed({"Stone's House": address}), {"Stone's House": address, "Seattle": None})
        self.assertEqual(placed(None), {"Stone's House": None, "Seattle": None})

    def build(self, text=""):
        return {place["name"]: place for place in assemble.build_locations(self.WIKI, self.rows(text), self.doctors, self.episodes, self.mined)}

    def test_a_schools_alumni_are_its_linked_lines_with_what_each_says(self):
        page = "'''A school'''.\n==Alumni==\n*[[Ada_Stone|Dr. Ada Stone]] graduated with an M.D.{{Source}}, and first in her class.<ref>[[Somewhere]], 1x02</ref>\n*Somebody unnamed\n==Notes==\n*[[Ben Quill]] visited.\n"
        self.assertEqual(wikitext.alumni(page), [{"name": "Ada Stone", "what": "graduated with an M.D., and first in her class"}])
        self.assertEqual(wikitext.alumni("==Alumni==\n*[[Ben Quill]] graduated with a Ph.D.\n*[[Ada Stone]] graduated with an M.D.{{Source}}\n"),
                         [{"name": "Ben Quill", "what": "graduated with a Ph.D."}, {"name": "Ada Stone", "what": "graduated with an M.D."}])
        self.assertEqual(wikitext.alumni("no such section"), [])

    def test_a_school_is_the_wikis_and_ms_row_for_the_same_school_wins(self):
        mined = {"Old College": [{"name": "Ada Stone", "what": "graduated with an M.D."}, {"name": "Nobody Here", "what": "graduated"}]}
        fixture = Assemble()
        fixture.setUp()
        ada = lambda doctors: next(doctor for doctor in doctors if doctor["name"] == "Ada Stone")["schools"]
        self.assertEqual(ada(fixture.build(schools_mined=mined)[1]), [{"school": "Old College", "whatFor": "graduated with an M.D."}])
        typed = [{"row": 2, "Doctor": "Ada Stone", "School": "old college", "What For": "medical school"}, {"row": 3, "Doctor": "Ada Stone", "School": "New School", "What For": ""}]
        self.assertEqual(ada(fixture.build(schools_mined=mined, schools=typed)[1]),
                         [{"school": "old college", "whatFor": "medical school"}, {"school": "New School", "whatFor": ""}])

    def test_the_year_someone_died_is_the_last_year_on_the_infoboxs_line(self):
        self.assertEqual(wikitext.year_died("{{Attending Infobox\n|died = [[Timeline#Season 5|June 10 or 11, 2009]]; [[Seattle]]\n|status = Deceased\n}}"), 2009)
        self.assertIsNone(wikitext.year_died("{{Attending Infobox\n|status = Alive\n}}"))

    def test_a_link_is_a_page_title_once_and_never_a_picture_or_a_category(self):
        text = "[[File:House.png|thumb]] [[ada_Stone|Ada]] and [[Ada Stone]] at [[Seattle#History|home]]. [[de:Haus]] [[Category:Locations]]"
        self.assertEqual(wikitext.linked_titles(text), ["Ada Stone", "Seattle"])

    def test_a_place_holds_the_doctors_and_patients_its_page_links_and_nobody_else(self):
        house = self.build()["Stone’s House"]
        self.assertEqual([(person["name"], person["kind"], person["slug"]) for person in house["people"]],
                         [("Ada Stone", "doctor", "ada-stone"), ("Nora Vale", "patient", None)])
        self.assertEqual(house["people"][1]["firstCase"]["episodeKey"], "GA 3x4")
        self.assertEqual((house["slug"], house["wikiTitle"]), ("stone-s-house", "Stone's House"))

    def test_the_place_with_the_most_people_is_first_and_an_empty_one_is_still_a_place(self):
        self.assertEqual(list(self.build()), ["Stone’s House", "Seattle"])

    def test_a_row_of_ms_makes_a_place_the_wiki_lacks_and_adds_to_one_it_has(self):
        places = self.build("OR 4,Ben Quill,GA 3x4,scrubbing in\nOR 4,Unnamed Patient (Timeline Two),,\nstone’s house,Ben Quill,,\n")
        self.assertIsNone(places["OR 4"]["wikiTitle"])
        self.assertEqual([person["kind"] for person in places["OR 4"]["people"]], ["doctor", "patient"])
        self.assertEqual(places["OR 4"]["people"][0]["seen"], [{"episodeKey": "GA 3x4", "order": 0, "episodeTitle": "What a Day Really", "note": "scrubbing in"}])
        self.assertEqual([person["name"] for person in places["Stone’s House"]["people"]], ["Ada Stone", "Ben Quill", "Nora Vale"])

    def test_a_person_who_is_no_doctor_and_no_patient_is_refused_with_a_guess(self):
        with self.assertRaisesRegex(tables.Refusal, r"locations.csv, row 2, column Person: 'Ben Quil' .* Did you mean Ben Quill\?"):
            self.build("OR 4,Ben Quil,,\n")

    def test_a_place_typed_nearly_as_the_wiki_titles_one_is_refused(self):
        with self.assertRaisesRegex(tables.Refusal, r"row 2, column Location: 'Stones House' is nearly the wiki's 'Stone's House'"):
            self.build("Stones House,Ben Quill,,\n")


class Wiki(unittest.TestCase):
    """The wiki is never asked in a test: its answers here are invented."""

    def setUp(self):
        self.asked = []
        self.real_ask, self.real_pause = wiki.ask, wiki.SECONDS_BETWEEN_REQUESTS
        wiki.SECONDS_BETWEEN_REQUESTS = 0
        self.latest = {"Old Page": 7, "Same Page": 3}

        def answer(parameters):
            self.asked.append(parameters)
            titles = parameters["titles"].split("|")
            if parameters["rvprop"] == "ids":
                return {"query": {"pages": [{"title": title, "revisions": [{"revid": self.latest[title]}]} for title in titles]}}
            return {"query": {"pages": [{"title": title, "revisions": [{"revid": self.latest[title], "slots": {"main": {"content": "new words"}}}]}
                                        for title in titles]}}
        wiki.ask = answer

    def tearDown(self):
        wiki.ask, wiki.SECONDS_BETWEEN_REQUESTS = self.real_ask, self.real_pause

    def test_changed_only_reads_again_just_the_pages_with_a_newer_revision(self):
        with tempfile.TemporaryDirectory() as directory:
            cache = wiki.Cache(directory)
            cache.write("Old Page", None, {"title": "Old Page", "revid": 6, "fetched": "2026-01-01", "text": "old words"})
            cache.write("Same Page", None, {"title": "Same Page", "revid": 3, "fetched": "2026-01-01", "text": "kept words"})
            pages = wiki.fetch_pages(["Old Page", "Same Page"], cache, changed_only=True)
            self.assertEqual((pages["Old Page"]["revid"], pages["Old Page"]["text"]), (7, "new words"))
            self.assertEqual(pages["Same Page"]["text"], "kept words")
            self.assertEqual([parameters["titles"] for parameters in self.asked if parameters["rvprop"] != "ids"], ["Old Page"])
            self.assertEqual(cache.read("Old Page", None)["revid"], 7)


class Apple(unittest.TestCase):
    RESULTS = [{"trackName": "First Light", "artistName": "Someone Else", "trackViewUrl": "https://music.apple.com/wrong?uo=4"},
               {"trackName": "First Light (Remastered)", "artistName": "The Lanterns", "trackViewUrl": "https://music.apple.com/right?i=7&uo=4"}]

    def test_the_title_and_the_performer_must_both_agree(self):
        self.assertEqual(apple.matching_link("First Light", "The Lanterns", self.RESULTS), "https://music.apple.com/right?i=7")
        self.assertIsNone(apple.matching_link("First Light", "Nobody Known", self.RESULTS))
        self.assertIsNone(apple.matching_link("Another Song", "The Lanterns", self.RESULTS))
        self.assertIsNone(apple.matching_link("First Light", "", self.RESULTS))


class Spotify(unittest.TestCase):
    TRACKS = [{"name": "First Light", "artists": [{"name": "Someone Else"}], "external_urls": {"spotify": "https://open.spotify.com/track/wrong"}},
              {"name": "First Light - Remastered", "artists": [{"name": "A Guest"}, {"name": "The Lanterns"}], "external_urls": {"spotify": "https://open.spotify.com/track/right"}},
              {"name": "First Light", "artists": [{"name": "The Lanterns"}]}]

    def test_the_title_and_one_of_the_artists_must_agree_as_for_apple(self):
        self.assertEqual(spotify.matching_link("First Light", "The Lanterns", self.TRACKS), "https://open.spotify.com/track/right")
        self.assertIsNone(spotify.matching_link("First Light", "Nobody Known", self.TRACKS))
        self.assertIsNone(spotify.matching_link("Another Song", "The Lanterns", self.TRACKS))
        self.assertIsNone(spotify.matching_link("First Light", "", self.TRACKS))

    def test_a_track_with_no_address_is_never_the_answer(self):
        self.assertIsNone(spotify.matching_link("First Light", "The Lanterns", self.TRACKS[2:]))


if __name__ == "__main__":
    unittest.main()
