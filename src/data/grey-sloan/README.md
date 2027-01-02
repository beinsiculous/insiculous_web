# Grey Sloan data

What `/grey-sloan/` draws. The plan and M's rulings are in the working set, at
`coordination/grey-sloan/plan.md`. Nothing here is read by a page yet.

## Typed by hand: `by-hand/`

CSV files, which any spreadsheet opens and saves. The first row of each is its header and must
stay as it is. A doctor is written as the fan wiki titles their page (`Addison Forbes
Montgomery`, not `Addison Montgomery`); an episode is written like `GA 6x24`, `PP 2x3` or
`S19 1x1`. A row the reader cannot take is refused in a sentence naming the file, the row and
the column.

| file | what a row is |
|---|---|
| `episodes.csv` | M's episode sheet, exported. Its row order is the watch order |
| `actor-photos.csv` | an actor, and the name of a Wikimedia Commons file that shows them, for an actor Wikidata gives no picture of. A third column, `Group`, says yes for a photograph of several people, which the profile then shows whole. Used only when Commons says the file's licence is a free one; run `photos` after a change |
| `building.csv` | a doctor, and yes or no: did they work in the building. Only for doctors the wiki's own page leaves in doubt |
| `schools.csv` | a doctor, a school, and what for: one the wiki's page for the school does not list, or your own words for one it does |
| `titles.csv` | a title the wiki's page for a doctor does not list (chief resident, double board certified), and the episode it dates from if wanted |
| `connection-kinds.csv` | a kind of connection, whether a row of that kind carries a count, and whether the kind makes two people family (family is drawn heaviest on the graph) |
| `connections.csv` | two doctors and a kind; a count where the kind takes one; an episode and a note if wanted. One row draws on both profiles |
| `patient-notes.csv` | something that happened to a doctor as a patient which the wiki does not list |
| `cases-by-hand.csv` | a case the wiki does not list, such as Station 19's: one row for each doctor on it, with the department the doctor worked it for |
| `intern-classes.csv` | a doctor, and a class of interns to put them in (the wiki's, by its seasons, or a new name), a note such as `Chief resident` or `Left`, or both; the episode the note dates from if wanted |
| `locations.csv` | a place, a doctor or a patient who was in it, and the episode and a note if wanted. A place the wiki has no page for (`OR 4`, a stairwell, a conference hotel) is made by its first row; a patient is written as a case names them |
| `song-links.csv` | a link for a song, which wins over the one looked up |

## Kept by the data step

`roles.csv` says which specialty each role the wiki writes stands for, and whether a doctor in
that role names the case's specialty (an attending does, a resident does not). `wiki-pages.csv`
names the wiki page of each episode. `mined.json` is what the wiki's pages said, with the
revision read; `apple-links.json` is each song's Apple Music page, or that none matched; `spotify-links.json` is the same for Spotify, looked up with a permission kept outside the repository (`scripts/grey_sloan/spotify.py`); `actor-photos.json` is, for each profile, the actor the wiki's page says plays them and a freely licensed photograph of that actor on Wikimedia Commons: its address, who took it and its licence, which `/grey-sloan/credits/` says for each. `pictures.json` is where the wiki keeps its own picture of each person, patient and place: only the address, since the pictures are ABC's and stay on the wiki's server. The pages show one set or the other, never a mix: `PICTURES_FROM` in `scripts/grey_sloan_data.py` is `wiki` now (M, 2027-01-02), and `commons` brings the actors' photographs and their credits back after a `build`. A drawing made for a profile wins over a Commons photograph, and with `wiki` is shown only where the wiki has no picture: a file named for the profile's slug in `public/grey-sloan/portraits/` (`zola-grey-shepherd.png`).
`crew-mined.json` is each director and writer the wiki has a page for, so an episode's credits link only where there is a page.
`schools-mined.json` is each school the wiki has a page for, with the alumni that page lists.
`interns-mined.json` is each class of interns on the wiki's Internship page, with who quit, was fired or died as an intern.
`locations-mined.json` is every page the wiki files under Locations, with the pages each links to.
`episodes.json`, `doctors.json`, `locations.json` and `about.json` are what the pages draw.

```
python3 scripts/grey_sloan_data.py find     # after new rows in episodes.csv: name their wiki pages
python3 scripts/grey_sloan_data.py mine     # read the wiki (--refresh reads every page again)
python3 scripts/grey_sloan_data.py mine --changed   # read again only the pages the wiki has changed; the weekly check
python3 scripts/grey_sloan_data.py songs    # look up songs not yet looked up; slow
python3 scripts/grey_sloan_data.py pictures # ask the wiki where its pictures are, after build; then build again
python3 scripts/grey_sloan_data.py photos   # find each profile's actor a free photograph, after build; then build again
python3 scripts/grey_sloan_data.py crew     # find which directors and writers have a page on the wiki
python3 scripts/grey_sloan_data.py schools  # read each school's alumni from the wiki
python3 scripts/grey_sloan_data.py interns  # read the wiki's classes of interns
python3 scripts/grey_sloan_data.py locations # read the wiki's page for each place (--changed, --refresh as for mine)
python3 scripts/grey_sloan_data.py build    # after any change to a file here
```

The cases, songs and people are from the [Grey's Anatomy Universe Wiki](https://greysanatomy.fandom.com/)
and are offered, as its text is, under CC BY-SA.
