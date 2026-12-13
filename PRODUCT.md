# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

**Primary:** Friends and family of the owner, plus the owner. They are Korean speakers who follow pro tennis. Most of them arrive through links the owner shares on KakaoTalk, so they usually open the site on a phone, often inside KakaoTalk's in-app browser.

**Their situation and job:** Matches in Europe and the Americas are played overnight in Korea. In the morning they open the site to see what was played while they slept and watch the highlights of the matches they care about. This catch-up is the main reason people visit.

**Secondary:** The owner, who runs the site. They tune the classification rules in `config/*.json` using `data/report.json`, and they read the feedback that comes in through the site's 의견 보내기 form.

## Product Purpose

Tennis Highlights gathers highlight videos from eight YouTube channels and shows them on one Korean page. The channels are Tennis TV, WTA, Australian Open, Roland-Garros, Wimbledon, US Open, tvN SPORTS and ENA SPORTS. Each video is labelled with its tournament, year, round, players, singles or doubles, and whether it is a full match or Top Plays. The page updates every day at 04:00 and 16:00 KST.

It exists so that nobody has to search eight channels, in two languages, to find last night's matches.

Success means a visitor on a phone in the morning can quickly see what is new since the last update and reach the match they want. (This follows from the confirmed job; no metric has been set.)

## Positioning

- It combines the official international channels with the Korean broadcasters (tvN SPORTS, ENA SPORTS) on one page.
- It sorts every video by match, not by channel. Videos of the same match are grouped together, and you can browse by tournament tier and round, by player, or by head-to-head.
- It works in Korean, Korean player names included (`알카라스`, `Sinner vs Alcaraz`).
- The 04:00 update is timed so that the night's European and American matches are ready by the Korean morning.

## Operating Context

- **Device:** Mostly phones. The site is opened from KakaoTalk links, and the app detects the KakaoTalk, NAVER and Samsung Internet in-app browsers. On phones, videos open in the YouTube app (an Android intent, or `youtube://` on iOS, with the web as a fallback). Desktop is secondary.
- **Time of day:** Mostly mornings, KST, catching up after the night's matches.
- **Sharing:** Visitors can share the current view by copying the link, or through KakaoTalk (Kakao JS SDK), SMS or email. Every view (tab, filters, search) is saved in the URL hash, so a shared link opens to the same view.
- **Freshness:** A chip in the header shows the last update time and the number of new videos. Tapping it opens the history of the last 30 updates.
- **Pipeline:** A Cloudflare Worker starts the GitHub Actions run at 04:00 and 16:00 KST, and GitHub's own schedule runs 10 minutes later as a backup. Each run collects new videos through the YouTube Data API (or through RSS when the API fails), classifies them, commits `docs/data/*.json`, and static hosting serves `docs/`.

## Capabilities and Constraints

**Confirmed constraints (binding):**
- **Link out, never rehost.** Videos stay on YouTube. Playing them inside the page uses YouTube's embed, and the footer says the rights belong to each channel.
- **Korean-only interface.** All UI text is in Korean. English appears only in proper names: tournaments, players and channels.
- **Phone-first.** Design for a phone held in one hand, opened from KakaoTalk, before desktop.
- **Static and free to run.** The site is plain files served by static hosting. GitHub Actions does the work and a Cloudflare Worker triggers it. There is no server and no database, so a feature that needs one, or a paid service, is out unless the owner decides otherwise.

**Shipped capabilities:**
- Tabs: `최신` (latest; the newest video of a match leads its group), `대회별` (by tournament), `선수별` (by player; pick two players for their head-to-head, `맞대결`), and `인기순` (most viewed, over the last week by default, or month, year or all time).
- Catch-up: `최신` opens with the videos collected since the visitor's last visit (on a first visit, the last 24 hours), marked `새 영상`, then a "여기까지 새 영상이에요" line, then the rest by day. The update chip says how many are new and flags a late update.
- Tournament order: Grand Slams, ATP Masters 1000, WTA 1000, ATP 500, WTA 500, Finals, team events, 250s. A tournament opens on its latest year, grouped by round from the final down.
- Search by tournament (`윔블던 2025`, `Rome`, `1000`) and by player, in Korean or English, including `A vs B`; a misspelt name gets a suggestion. On phones search and filters sit behind a `찾기` button.
- Filters: tour (ATP or WTA), kind (`단식`, `복식 · 혼합복식`, `Top Plays`), `풀매치만`, and channel.
- Players ranked 1 to 5 in ATP or WTA singles (from ESPN, refreshed every run) carry a `3위`-style badge.
- Each card shows the tournament, year, round (in Korean), players, when it was uploaded (KST, as 오늘 · 어제 · a date), court surface (hard, clay or grass, colour-coded), channel, full-match tag, duration and view count, plus buttons to share that one video and to open it in the YouTube app.
- An `영상 바로 보기` toggle plays videos inside the page. Without it, tapping a thumbnail opens YouTube (the app on phones).
- A light/dark theme (following the phone's setting until changed) and a `의견 보내기` form at the bottom of the page (sent to the owner's Google Form).
- First paint from `docs/data/latest.json` (the newest 300 videos); the full archive loads behind it.

**Data scope:** Videos uploaded since 2022-01-01. It leaves out videos under 2 minutes, matches from before 2012 (going by the year in the title), and non-match content such as training, press conferences, interviews, draws and ceremonies (see `config/filters.json`). It held 22,157 videos as of 2026-12-12.

**Stack facts:** Vanilla HTML, CSS and JS in `docs/`, with no build step. Python scripts in `scripts/` collect and classify the videos, and the rules live in `config/*.json`. A local preview runs with `python -m http.server 8000 -d docs`.

**Terminology:** 최신, 대회별, 선수별, 인기순, 맞대결, 풀매치, Top Plays, 단식, 복식 · 혼합복식, 새 영상, 찾기, 영상 바로 보기, 의견 보내기, 초기화.

**Open, undecided:**
- **Canonical URL.** `docs/index.html` declares `https://tennistv.pages.dev/` as canonical and as the share URL, but the README links `https://blueblue1244.github.io/tennis-highlights/`. Which one is primary has not been confirmed.

**Decided:**
- **Pinch zoom stays off** (owner's decision, 2026-12-13). Pinch and double-tap zoom remain disabled (`user-scalable=no`, `touch-action: pan-x pan-y`, `lockZoom()`). To make up for it, text has to be readable on a phone without zooming: no small muted text where people need to read it.

## Brand Commitments

- **Name:** Tennis Highlights.
- **Assets:** the tennis-ball mark (`docs/favicon.svg`, and inline in the header) and the link preview image `docs/og.png` (1200×630).
- **Voice (as written in the shipped copy, not separately confirmed):** plain, polite Korean in the 해요체 style (`알려 주세요`, `보내지 못했어요`). Short and functional, with examples given in placeholders.
- **Attribution:** the footer credits the eight source channels and ESPN for rankings, and says the video rights belong to each channel.

## Evidence on Hand

- Real data: `docs/data/videos.json` and `docs/data/meta.json` (the last 30 updates), `data/rankings.json`, `data/views.json`, `data/report.json` (per-channel pass and exclusion counts, and titles that were not classified).
- Assets: `docs/og.png` and `docs/favicon.svg`.
- There is no analytics, no visitor count, no testimonials and no press. Don't invent usage numbers or quotes.

## Product Principles

1. **Morning catch-up comes first.** What is new since the last update, from last night's matches, should be the first thing a phone visitor finds.
2. **A curator, not a host.** Find, label and group the videos, then send people to the official channels. The rights stay with the channels.
3. **Korean, for the people it's shared with.** Korean UI and Korean player names. English appears only where it is the proper name.
4. **One hand, opened from KakaoTalk.** Assume a phone, an in-app browser and a short visit. Hand off to the YouTube app when that is better.
5. **Costs nothing to run.** Static files and scheduled jobs. Any idea that needs a server, an account or a paid service has to clear that bar first.
