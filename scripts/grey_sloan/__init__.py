"""Grey Sloan: the data step behind /grey-sloan/.

The miner (wiki.py, wikitext.py) reads the fan wiki's episode pages; the reader (tables.py) reads
the files M types by hand; assemble.py turns both into the JSON the pages draw. Nothing here runs
in a build or in CI: scripts/grey_sloan_data.py is run by hand, and its output is committed.
"""
