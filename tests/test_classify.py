import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from classify import Classifier, load_json  # noqa: E402

CHANNELS = {c["key"]: c for c in load_json(ROOT / "config" / "channels.json")}
CLF = Classifier(ROOT / "config", rankings={})


def run(ch, title, published="2026-06-01T10:00:00Z", dur=None):
    rec = {"t": title, "p": published}
    if dur:
        rec["d"] = dur
    v, _ = CLF.classify("vid", rec, CHANNELS[ch])
    return v


def pid(name):
    from textutil import name_key
    return CLF.registry.full[name_key(name)]


class MatchHighlights(unittest.TestCase):
    def test_tennistv_final(self):
        v = run("tennistv", "Carlos Alcaraz vs Jannik Sinner For The Title! 🏆 | Rome 2025 Final Highlights")
        self.assertEqual((v["k"], v["tn"], v["rd"], v["yr"], v["tour"], v["ev"]), ("m", "rome", "F", 2025, "atp", "S"))
        self.assertEqual((v["a"], v["b"]), ([pid("Carlos Alcaraz")], [pid("Jannik Sinner")]))

    def test_wta_full_match(self):
        v = run("wta", "An Incredible Title Defense 🏆 Iva Jovic vs. Peyton Stearns | 2026 Guadalajara Final | WTA Full Match")
        self.assertEqual((v["tn"], v["rd"], v["tour"], v.get("full")), ("guadalajara", "F", "wta", 1))
        self.assertEqual(v["a"], [pid("Iva Jovic")])

    def test_ao_classic(self):
        v = run("ao", "Serena Williams v Sloane Stephens Extended Highlights | Australian Open 2013 Quarterfinal")
        self.assertEqual((v["tn"], v["rd"], v["yr"], v["tour"]), ("australian-open", "QF", 2013, "wta"))

    def test_uso_doubles(self):
        v = run("usopen", "Siniakova/Townsend vs. Mertens/Shnaider Full Match | 2026 US Open Semifinal")
        self.assertEqual((v["ev"], v["tour"], v["rd"], v.get("full")), ("D", "wta", "SF", 1))
        self.assertEqual(len(v["a"]), 2)
        self.assertEqual(len(v["b"]), 2)

    def test_uso_round_number(self):
        v = run("usopen", "Yunchaokete Bu vs Michael Zheng Full Match | 2026 US Open Round 2")
        self.assertEqual(v["rd"], "R64")
        self.assertEqual(v["b"], [pid("Michael Zheng")])

    def test_wimbledon_full_replay(self):
        v = run("wimbledon", "A BLOCKBUSTER Final | Jannik Sinner vs Alexander Zverev Full Match Replay | Wimbledon 2026")
        self.assertEqual((v["tn"], v["rd"], v.get("full"), v["a"]), ("wimbledon", "F", 1, [pid("Jannik Sinner")]))

    def test_wimbledon_gentlemen(self):
        v = run("wimbledon", "Carlos Alcaraz vs Jannik Sinner | Gentlemen's Singles Final Highlights | Wimbledon 2025")
        self.assertEqual((v["rd"], v["tour"], v["ev"]), ("F", "atp", "S"))

    def test_china_open_reversed_name(self):
        v = run("wta", "The First Chinese Champion in China Open History 🏆 Zheng Qinwen vs. Mirra Andreeva | WTA Full Match")
        self.assertEqual((v["tn"], v["a"], v["b"]), ("beijing", [pid("Qinwen Zheng")], [pid("Mirra Andreeva")]))

    def test_osaka_is_player_not_tournament(self):
        v = run("wta", "Naomi Osaka vs. Coco Gauff | 2025 Tokyo Semifinal | WTA Match Highlights")
        self.assertEqual((v["tn"], v["rd"]), ("tokyo", "SF"))

    def test_doubles_tennistv(self):
        v = run("tennistv", "Granollers/Zeballos vs Arevalo/Pavic | Rome 2025 Doubles Final Highlights")
        self.assertEqual((v["ev"], v["tour"], v["rd"]), ("D", "atp", "F"))

    def test_mixed(self):
        v = run("usopen", "Errani/Vavassori vs Swiatek/Ruud | Mixed Doubles Final Highlights | 2025 US Open")
        self.assertEqual((v["ev"], v["tour"]), ("X", "mix"))

    def test_next_gen_final(self):
        v = run("tennistv", "Joao Fonseca vs Learner Tien | Next Gen ATP Finals 2024 Final Highlights")
        self.assertEqual((v["tn"], v["rd"], v["yr"]), ("next-gen-finals", "F", 2024))

    def test_atp_finals_round_robin(self):
        v = run("tennistv", "Sinner vs Fritz | Nitto ATP Finals 2025 Round Robin Highlights")
        self.assertEqual((v["tn"], v["rd"]), ("atp-finals", "RR"))


class MultiAndEdgeCases(unittest.TestCase):
    def test_semicolon_two_matches_is_multi(self):
        v = run("tennistv", "Muller vs Munar; Nishikori vs Shang; | Hong Kong Semi-Finals Highlights")
        self.assertEqual((v["k"], v.get("mu"), v["tn"], v["rd"]), ("m", 1, "hong-kong", "SF"))
        self.assertGreaterEqual(len(v["a"]), 3)

    def test_semicolon_one_match_is_not_multi(self):
        v = run("tennistv", "Shelton vs Mannarino; One Of The BEST MATCHES Of The Season | Paris 2025 Highlights")
        self.assertNotIn("mu", v)
        self.assertEqual((v["a"], v["b"]), ([pid("Ben Shelton")], [pid("Adrian Mannarino")]))

    def test_featuring_list_with_city_surname(self):
        v = run("wta", "Day 2 in Tokyo featuring Osaka, Swiatek and more | WTA Match Highlights")
        self.assertEqual((v["k"], v.get("mu"), v["tn"]), ("m", 1, "tokyo"))
        self.assertIn(pid("Naomi Osaka"), v["a"])

    def test_in_action_list_is_multi(self):
        v = run("tennistv", "Khachanov vs Nishikori, Fils, Norrie and Sonego In Action | Hong Kong Day 3 Highlights")
        self.assertEqual(v.get("mu"), 1)

    def test_city_word_is_place(self):
        v = run("tennistv", "Kei Nishikori vs Alexandre Muller For The Title! | Hong Kong Final 2025 Highlights")
        self.assertEqual((v["tn"], v["rd"], v["a"], v["b"]),
                         ("hong-kong", "F", [pid("Kei Nishikori")], [pid("Alexandre Muller")]))

    def test_unknown_player_keeps_raw_name(self):
        v = run("tennistv", "Zork Blorpman vs Jannik Sinner | Rome 2025 Highlights")
        self.assertEqual((v["k"], v.get("xa"), v["b"]), ("m", "Zork Blorpman", [pid("Jannik Sinner")]))
        self.assertNotIn("a", v)

    def test_other_first_name_is_someone_else(self):
        v = run("ao", "Carlos Taberner v Billy Harris Highlights | Australian Open 2025 Qualifying Second Round")
        self.assertNotIn("b", v)
        self.assertEqual((v.get("xb"), v["rd"]), ("Billy Harris", "Q"))

    def test_compound_surname_suffix(self):
        v = run("wta", "Bouzas Maneiro vs. Sorribes Tormo | 2025 Madrid Second Round | WTA Match Highlights")
        self.assertEqual((v["a"], v["b"]), ([pid("Jessica Bouzas Maneiro")], [pid("Sara Sorribes Tormo")]))

    def test_advance_phrases(self):
        v = run("wimbledon", "Fritz flies into the quarters | Taylor Fritz vs Jordan Thompson | Highlights | Wimbledon 2025")
        self.assertEqual(v["rd"], "R16")
        v = run("tennistv", "Tommy Paul Battles Adrian Mannarino For A Place In Round 3 | Miami 2026 Highlights")
        self.assertEqual(v["rd"], "R64")

    def test_title_year_past_the_upload(self):
        # a year later than the upload by more than one is not the match's year (LA 2028 is the Olympics)
        v = run("tennistv", "Sinner vs Alcaraz Highlights On The Road To LA 2028 | Indian Wells 2024", published="2024-03-15T10:00:00Z")
        self.assertEqual((v["tn"], v["yr"]), ("indian-wells", 2024))
        # a season that starts in late December carries next year's number
        v = run("tennistv", "Novak Djokovic vs Rinky Hijikata | Brisbane 2025 Highlights", published="2024-12-31T10:00:00Z")
        self.assertEqual(v["yr"], 2025)

    def test_year_marks_the_tournament(self):
        v = run("tennistv", "Carlos Alcaraz vs Jannik Sinner: First Meeting Since US Open Final | Beijing 2025 Final Highlights")
        self.assertEqual((v["tn"], v["rd"]), ("beijing", "F"))


class Korean(unittest.TestCase):
    def test_tvn_day_match_without_highlight_word(self):
        v = run("tvn", "[ATP 파이널스 토리노] DAY 3 카를로스 알카라스 vs 테일러 프리츠")
        self.assertEqual((v["k"], v["tn"], v["a"], v["b"]),
                         ("m", "atp-finals", [pid("Carlos Alcaraz")], [pid("Taylor Fritz")]))

    def test_tvn_seoul_challenger(self):
        v = run("tvn", "[ATP 100 서울오픈 챌린저] 단식 결승 시마부쿠로 쇼 vs 콜먼 웡")
        self.assertEqual((v["tn"], v["rd"], v["tour"]), ("seoul-challenger", "F", "atp"))

    def test_ena_comma_doubles(self):
        v = run("ena", "[2026 데이비스컵 2차 최종 본선 진출전]남지성,박의성 VS 발리지,수레시 #하이라이트")
        self.assertEqual((v["ev"], v["tn"]), ("D", "davis-cup"))
        self.assertEqual(set(v["a"]), {pid("Ji Sung Nam"), pid("Uisung Park")})

    def test_ena_davis_cup_doubles(self):
        v = run("ena", "[2026 데이비스컵 FINALS] 결승 이탈리아vs스페인 복식 〡L.무세티XA.바바소리 vs C.알카라스XM.그라놀러스")
        self.assertEqual((v["tn"], v["rd"], v["ev"], v["yr"]), ("davis-cup", "F", "D", 2026))
        self.assertEqual(set(v["a"]), {pid("Lorenzo Musetti"), pid("Andrea Vavassori")})
        self.assertEqual(set(v["b"]), {pid("Carlos Alcaraz"), pid("Marcel Granollers")})

    def test_ena_davis_cup_singles(self):
        v = run("ena", "[2026 데이비스컵 FINALS] 준결승 영국 vs 스페인 단식 2경기 〡아서 페리 vs 카를로스 알카라스")
        self.assertEqual((v["rd"], v["ev"], v["tour"]), ("SF", "S", "atp"))
        self.assertEqual(v["a"], [pid("Arthur Fery")])

    def test_decomposed_hangul_title(self):
        # ENA uploaded the 2026 Davis Cup Finals with titles in decomposed jamo (NFD): same on screen,
        # but none of the Korean words matched, so every one of them was dropped as 'not tennis'
        import unicodedata
        title = "[2026 데이비스컵 FINALS] 결승 이탈리아 vs 스페인 단식 1경기 〡L.무세티 vs 라파엘 호다르"
        nfd = unicodedata.normalize("NFD", title)
        self.assertNotEqual(nfd, title)
        v = run("ena", nfd)
        self.assertEqual((v["tn"], v["rd"], v["ev"]), ("davis-cup", "F", "S"))
        self.assertEqual(v["t"], title)  # stored and shown in composed form
        self.assertEqual(v["a"], [pid("Lorenzo Musetti")])

    def test_ena_initials(self):
        v = run("ena", "[2026 데이비스컵 FINALS] 결승 이탈리아 vs 스페인 단식 2경기 〡 F.코볼리 vs C.알카라스")
        self.assertEqual(v["a"], [pid("Flavio Cobolli")])

    def test_non_tennis_dropped(self):
        self.assertIsNone(run("tvn", "[UFC] 이스라엘 아데산야 vs 로만 코필로프"))
        self.assertIsNone(run("ena", "[2026 K리그 37R] 서울 vs 대전 하이라이트"))
        self.assertIsNone(run("ena", "[2026 코리아오픈 배드민턴] 안세영 결승 하이라이트"))


class CompilationsAndFilters(unittest.TestCase):
    def test_top_plays_with_player(self):
        v = run("tennistv", "This Level Should Be Illegal 🙏 | Carlos Alcaraz: Top 10 Shots Of 2026!")
        self.assertEqual((v["k"], v["a"]), ("t", [pid("Carlos Alcaraz")]))

    def test_top_plays_reel(self):
        v = run("tennistv", "Rafa Jodar's RECORD BREAKING 2026 Season 🤩 | 2026 ATP Highlight Reel")
        self.assertEqual((v["k"], v["a"]), ("t", [pid("Rafael Jodar")]))

    def test_top_plays_generic(self):
        v = run("rg", "Men's singles Best Points | Roland-Garros 2026")
        self.assertEqual((v["k"], v["tn"], v["tour"]), ("t", "roland-garros", "atp"))
        self.assertNotIn("a", v)

    def test_day_highlights(self):
        v = run("ao", "Day 5 Highlights | Australian Open 2025")
        self.assertEqual((v["k"], v["tn"]), ("t", "australian-open"))

    def test_excluded(self):
        for ch, t in [
            ("wimbledon", "\"Mum left a couple of times!\" | Jannik Sinner Champion's Dinner Speech | Wimbledon 2026"),
            ("tennistv", "Hot Shot: Alcaraz's incredible tweener"),
            ("ao", "Australian Open 2025 Draw Reaction"),
            ("tennistv", "Sinner Press Conference | Rome 2025"),
            ("wta", "Behind The Scenes with Coco Gauff"),
            ("tennistv", "Jannik Sinner Practice Session | Turin"),
            ("ao", "Australian Open 2027 | Asia Pacific Wildcard Playoffs | Saturday"),
            ("wimbledon", "Can these Wimbledon stars draw their spirit animal? | Young Reporter puts them to the test!"),
            ("ao", "No Sinner? No worries! AO27 predictions | Pod Laver Arena"),
            ("wta", "Trophy Ceremony | 2025 Madrid"),
            ("tennistv", "Djokovic On LA 2028, Alcaraz Talks Recovery & More! | Best Of Indian Wells 2024 Media Day"),
        ]:
            self.assertIsNone(run(ch, t), t)

    def test_long_video_is_full_match(self):
        v = run("ao", "Novak Djokovic v Roger Federer | Australian Open 2016 Semifinal", dur=3 * 3600)
        self.assertEqual(v.get("full"), 1)

    def test_under_two_minutes_is_left_out(self):
        title = "Novak Djokovic v Carlos Alcaraz Highlights | Australian Open 2025 Quarterfinal"
        self.assertIsNone(run("ao", title, dur=119))
        self.assertIsNone(run("usopen", "Coco Gauff Wins Epic 39-Shot Rally | 2026 US Open", dur=112))
        self.assertIsNotNone(run("ao", title, dur=120))
        self.assertIsNotNone(run("ao", title))  # length not fetched yet: kept until it is known

    def test_matches_before_2012_are_left_out(self):
        self.assertIsNone(run("ao", "Roger Federer v Lleyton Hewitt Full Match | Australian Open 2010 Fourth Round"))
        self.assertIsNone(run("usopen", "Chris Evert vs. Tracy Austin Iconic Full Match | 1979 US Open Final"))
        self.assertIsNone(run("tennistv", "When Tennis Becomes WAR: Andy Murray vs Novak Djokovic Epic! | Rome 2011 Extended Highlights"))
        v = run("ao", "Novak Djokovic v Rafael Nadal Full Match | Australian Open 2012 Final")
        self.assertEqual((v["k"], v["yr"]), ("m", 2012))
        # no year in the title: the upload year counts
        self.assertIsNotNone(run("tennistv", "Carlos Alcaraz vs Jannik Sinner Extended Highlights", published="2022-05-01T10:00:00Z"))


class Learning(unittest.TestCase):
    def test_unknown_names_are_learned(self):
        clf = Classifier(ROOT / "config", rankings={})
        raw = {"tennistv": {
            "x1": {"t": "Joe Bloggs vs Jannik Sinner | Hamburg 2025 Highlights", "p": "2025-05-20T10:00:00Z"},
            "x2": {"t": "Bloggs vs Fritz | Hamburg 2025 Quarter-Final Highlights", "p": "2025-05-21T10:00:00Z"},
        }}
        videos, _, _ = clf.classify_all(raw, [CHANNELS["tennistv"]])
        by = {v["id"]: v for v in videos}
        self.assertIn("x1", by)
        bloggs = by["x1"]["a"][0]
        self.assertEqual(clf.registry.p[bloggs]["name"], "Joe Bloggs")
        self.assertEqual(clf.registry.p[bloggs]["tour"], "atp")
        self.assertEqual(by["x2"]["a"], [bloggs])
        self.assertEqual(by["x2"]["rd"], "QF")


if __name__ == "__main__":
    unittest.main()
