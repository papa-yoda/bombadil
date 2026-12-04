import unittest
from unittest.mock import patch

import httpx

from app.services.open_library import search_books


class OpenLibrarySearchTest(unittest.IsolatedAsyncioTestCase):
    def mock_catalog(self, docs):
        client = self.enterContext(patch("app.services.open_library.httpx.AsyncClient"))
        get = client.return_value.__aenter__.return_value.get
        get.return_value = httpx.Response(
            200, json={"docs": docs}, request=httpx.Request("GET", "https://openlibrary.org/search.json")
        )
        return get

    async def test_unrelated_catalog_hits_are_discarded(self):
        self.mock_catalog([
            {"title": "The future generation", "author_name": ["China Martens"]},
            {"title": "BANGARADA MANUSHYA", "author_name": ["A. Nā Prahlādarāv"]},
            {"title": "Waldara Answers", "author_name": ["William Swygard"]},
        ])
        self.assertEqual(await search_books("that one book where there are seven people fighting"), [])

    async def test_metadata_matches_are_ranked_and_unrelated_words_are_rejected(self):
        get = self.mock_catalog([
            {"title": "Dune Frank Herbert Companion"},
            {"title": "Dune", "author_name": ["Fránk Herbert"]},
            {"title": "Dune", "author_name": ["Franklin Herbert"]},
            {"title": "Dune", "subtitle": "Frank Herbert"},
        ])
        results = await search_books("Dune, Frank Herbert")
        self.assertEqual(
            [(row["title"], row["subtitle"], row["author"]) for row in results],
            [
                ("Dune", "Frank Herbert", None),
                ("Dune", None, "Fránk Herbert"),
                ("Dune Frank Herbert Companion", None, None),
            ],
        )
        params = get.call_args.kwargs["params"]
        self.assertIn('(title:"herbert" OR work_subtitle:"herbert" OR author:"herbert")', params["q"])
        self.assertLessEqual(params["limit"], 8)
        self.assertIn("subtitle", params["fields"].split(","))
