# Bixi or Metro? Live Bixi availability around Montréal metro stations

GEOG 464, A2 MVP. Alesia Rambure-Keim.

## Render link: https://project-folder-70rt.onrender.com/
## Github link: https://github.com/Alesia-R/Project-Folder

## Five sentences

1. **Problem:** Right now the average commuter cannot easily find out whether it is more convenient to take a Bixi or the metro for a short distance, especially when there are delays in service or bikes are running out.
2. **Audience:** The average commuter, especially in high-density areas where many types of transport come together.
3. **Core action:** A commuter can see, right now, whether there are Bixi bikes (or free docks) at the stations within a 4-minute walk of their metro station.
4. **Data:** BIXI's open GBFS feed (station locations, and live bikes and docks), and the STM's GTFS feed (the 68 metro stations and their lines, and the bus routes and stops).
5. **Not a routing app:** This is not another routing app, but it can plan your trip. It shows bus routes and stops only inside the circle you choose, as context; it shows live availability and STM service notices for short distances so you can decide. Any other form of transportation is outside the scope of this tool.

## What the website does now

- **Home page:** opens first, with my drawing and three buttons. "Métro service" opens the map with the side panel, "Add info" opens the map ready to add a point, and "About this map" shows who it is for, why it matters and the sources.
- **Choose a place:** your location, a métro station (click or search), or either end of a checked trip. A dashed circle shows how far you are willing to walk, set with the slider.
- **Move the circle:** drag the round handle in its middle (or use the arrow keys). Everything inside updates as it moves.
- **Inside the circle:** Bixi stations coloured by live bikes or free docks, the métro lines in their STM colours, and the bus routes and stops. The side panel counts the bus routes and stops and the métro lines and stations, with a chip for each.
- **Land area (closed until opened):** "Want to learn about the transportation land area in your neighbourhood?" shows the land split by nearest station (on the map and as a donut chart), the top modes and what is available right now. It covers métro and Bixi only, not buses.
- **Show on the map:** three switches turn the Bixi, métro and bus layers on or off.
- **Check a trip:** the métro route between two places and the STM disruptions or notices on it.
- **Add a point:** readers can mark a Bixi dock problem, a métro elevator or escalator that is out, or an unsafe bike route. Points are shared through Firebase and the person who added a point can delete it.
- **Refresh:** the button beside "Show my location" puts the map back to how it opened. "← Home" returns to the home page.

## Folder

```
Project Folder/
  data/
    bixi_station_information.json  BIXI station list, saved from the GBFS feed on 2026-10-09
    stm_metro_stations.csv         68 metro stations from the STM GTFS (stops.txt), with their lines
    bixi_stations.geojson          written by the notebook: 1,088 stations + nearest metro and distance
    metro_stations.geojson         written by the notebook: 68 stations + Bixi stations and docks within 300 m
    bus_routes.geojson             206 STM bus routes (one shape per direction), from the STM GTFS feed
    bus_stops.geojson              8,558 STM bus stops, from the STM GTFS feed
  notebooks/
    bixi_metro.ipynb               reads, cleans, joins, writes and checks the Bixi and métro GeoJSON files
  scripts/
    make_bus_data.py               rebuilds the two bus files from a new STM GTFS download
  site/
    index.html, style.css, app.js  the home page and the map
    home.js                        switches between the home page and the map
    memory.js                      "Add a point": saves readers' points in Firebase
    images/home-drawing.png        my drawing on the home page
  server.js                        local server; also passes the STM service-status request with the API key
  README.md
```

## How to run it

1. Open the whole project folder in VS Code (not just `site/`, because the page loads `../data/`).
2. Run `notebooks/bixi_metro.ipynb` top to bottom. The last two cells should print `All checks passed` and `Metro file OK`.
3. Install Node.js 20.6 or newer if it is not already installed.
4. Create a `.env` file in the project folder (you can copy `.env.example`) and set `STM_API_KEY=your_stm_api_key`. Keep `.env` private; it is excluded from Git. The service-status endpoint uses the API key (`apiKey` request header); it does not require the separate API secret.
5. In a terminal opened at the project folder, run `node --env-file=.env server.js` and open `http://localhost:3000`. The home page opens first; press "Métro service" to open the map. The local server securely proxies the STM service-status request. The STM feed and BIXI availability refresh every 60 seconds.
6. To update the bus routes and stops (the STM changes them each season), download the [STM GTFS zip](https://www.stm.info/sites/default/files/gtfs/gtfs_stm.zip), unzip it, and run `python3 scripts/make_bus_data.py <unzipped folder> data`.

## The pipeline

- **Cleaning:** 1,121 stations in the feed. 33 dropped because they are outside a box around Greater Montréal: 4 test stations at 0, 0, 25 in Sherbrooke and 4 in Chambly. 0 duplicate ids. 1,088 kept. Columns kept: `station_id`, `name`, `capacity`.
- **Join:** both layers converted to MTM zone 8 (EPSG:32188) so distances are in metres. Each Bixi station gets its nearest metro (`metro_name`, `lines`, `metro_dist_m`) and `near_metro` (within 300 m, about a 4-minute walk). Each metro station gets `bixi_nearby` and `docks_nearby`.
- **Result:** 209 of 1,088 Bixi stations are within 300m of a metro station. Langelier is the only metro station with no Bixi station within 300m.
- **Live data:** bike and dock counts change every few seconds, so they are not saved in the GeoJSON. The page reads `station_status.json` from BIXI and joins it to the stations by `station_id`. A local server proxies STM's i3 service-status API so the key is not exposed in the browser.

## Sources and licences

| Data | Source | Licence |
|---|---|---|
| Bixi stations and live availability | [BIXI Montréal GBFS feed], listed on [Données Québec](https://www.donneesquebec.ca/recherche/fr/dataset/89fdc53c-cf70-485f-ab1a-9b10044d9f15) | Creative Commons Attribution, © BIXI Montréal |
| Metro stations and lines; live service status | [STM open data](https://www.stm.info/en/about/developers), listed on [Données Québec](https://www.donneesquebec.ca/recherche/fr/dataset/a0073997-3a02-4c34-8acf-758a2ee950f4) | CC BY 4.0, © Société de transport de Montréal |
| Bus routes and stops | [STM GTFS feed](https://www.stm.info/en/about/developers) (downloaded 2026-12-02, made into GeoJSON by `scripts/make_bus_data.py`) | CC BY 4.0, © Société de transport de Montréal |
| Readers' points ("Add a point") | Stored in Google Firebase (Firestore), project `a4-geog464-rambure` | Written by the map's readers |
| Home page drawing | My own drawing | © Alesia Rambure-Keim |
| Basemap | Esri World Light Gray Canvas (base and labels) | © Esri, HERE, Garmin, © OpenStreetMap contributors |
| Address search (Check a trip) | [Nominatim](https://nominatim.org/), OpenStreetMap | © OpenStreetMap contributors, ODbL |

## Not in this iteration

- It does not include trip times or routing because this is not a routing app.
- Bixi stations outside Montréal are not supposed to be here, but some are shown. I'm not sure how to fix that. 
- It runs locally for A2 and a public link comes in A3.

## Testing

- **Check cells:** the notebook's check cells test the count (1,088), the coordinate system (EPSG:4326), a box around Montréal, and that every popup field exists. The box is what caught the 4 test stations at latitude 0, longitude 0, which would have put dots off the coast of Africa.
- **Stranger test:** Adam Garcia used the site to search for the nearest metro near his home. He was unable to find any bixi stations around his location since the radius for bixi stations around the metro that I had originally imput was too small, so I increased the size to 300m. 

## AI disclosure

- **Lane:** Blue
- **Tools and model:** I copied what I had used in lab 3 and 4 myself in order to help me model it. Then, I used the Bixi page and Claude in the Claude app. 
- **What I asked Claude:** Claude read the code I had written for my other labs, then helped me create the Bixi cell print each cleaning step's count, added a guard in `app.js` so the near-metro checkbox does not crash if the live feed fails, and drafted the souce and license part in this README. I also asked why my code failed at the last minute. It also helped me understand the Bixi GBFS. 
- **What I kept from my own work:** the Bixi/metro join, the 300 m cut-off, the live `station_status` fetch and the bike/dock toggle in `app.js`.
- **What I accepted, changed or rejected, and why:** I accepted the changes to the layout since they looked nice and the interace was easier to use. My code failed at the last minute, and I accepted the changes to help re-boot it -- I had too many copies on my computer, so I gave it permission to clean up my folders. Claude suggested adding some more complex parts to make it seem more professional and that is what I rejected. I rejected that because I did not fully understand the code and it was out of my rhelm, and not authentic to my work. Also, I kept that page reads `station_status.json` from BIXI and joins it to the stations by `station_id`. It also helped me create the Geojson for the bixi file and metro.
- **How I tested it:** I re-ran the notebook (both checks pass) and opened the page with Live Server. I checked it with my testing person as well. 
- **What stayed mine:** The idea, the audience, the story text, the 300 m choice, and cutting Twitter scraping from this iteration, the data, the information I put in. 

## After the demo
- **neighbours answer:** It would be nice if there was some way to connect the metro stops into actual lines so that it isnt just random stops. The visualisation would be better. 
- **Today I will fix:** I changed the display first and organized them in a way that presents all the stops as connected per line. For example, all greens tops, conencted with a through green line. 
Then, IF the metro station is down, I highlighted them in red, IF multiple sequential stations are down, I made the affected segment red. In the future, I will fix the bus data coming from the API to be connected to a busstop.sph in order to see the radius of metro stops that may also be down.  

## A3 card with all test cases
1. Cold start | pass / fault: It passed, no red lines. 
2. Read every label | 
  de la Gauchetière / St-Alexandre
  Capacity: 19 docks
  Nearest metro: Square-Victoria–OACI (Orange), 136 m
  No live data 
  
  - Some bixi stations (when grey) read 'no live data' in the popup. It is also in the legend already. 
3. Ask twice | No issues. 
4. The edge | No issues. 
5. The data does not come | I blocked metro_stations.geojson data in Network and my entire map went blank. In the side panel, it just reads "Live STM service status. Loading STM service status..." and the title bar reads "Could not load the station files. Open the console (F12) for details." 
The console is reading error "app.js:420 TypeError: Failed to fetch
    at getJSON (app.js:367:10)
    at app.js:373:56" 
  - I made a change in app.js so that if the metro file crashes or if the bixi file crashes, instead of reading "Live STM service status. Loading STM service status..." in the status bar, the description clearly describes what is happening. 
  - The side bar now says "The sidebar says: "STM service status was not checked, because the map could not load its station data. Try reloading the page" if the bixi file fails. 
  - If the metro file fails, it reads "Checked at 5:52 PM. The metro station file did not load, so notices are listed here but not shown on the map."
  - I took "Open the console (F12) for details" out of the messages, since a commuter won't use it.
6. On a phone (size view and my phone) |
  The "want to..." and "Bikes available" tabs block the view of the map when it is on a phone. I added two toggle arrows that allows the user to close the tabs in order to see the map better. 

    The fold away panels both have a arrow beside their heading. Clicking the heading or the arrow to fold the panel down to just its title, and clickig it again opens it. 
    
    Both use the same small function, collapsiblePanel, and the styles are at the bottom of style.css.
7. Mouse in my pocket | No issues. 
8. Accessibility audit | 
  Scored 96: 
  Red lines read: 
  - "Touch targets do not have sufficient size or spacing." 
  - "Identical links have the same purpose."

  I changed the sizing of the touch targets, and fixed the links. I also changed the basemap credit to be correct. Scored 100 afterwards. 

## Lines that do the work
  - app.js lines 476-487 are the ones that fetch both the GeoJSON files and ensures that if one failes the map still runs with the other. 
  - app.js line 451 is the key join since it matches live bikes and docks to stations by station_id 
  - app.js lines 77-86 counts bikes or docks dependant on "take" or "return" mode, and picks the colour class for the donut chart. 
  - app.js lines 558-561 refreshes the Bixi and STM data ever 60 seconds so that it stays relevant. 
  app.js line 198 is the core logic. It keeps only the metro alerts and decides whether each one is a station notice or a line disruption, and works out which station it affects 
  - app.js line 177 and 184 find the affected stations, either from STM stop codes or from station names in the alert text 
  - app.js line 316 turns affected stations and stretches of the metro line red on the map 
**Lines that do the work specifically for the A3 feature** 
  - app.js lines 748-768 are where the slider sets walkM, then resizes the circle and recalculates everything 
  - apps.js line 417 draws the dashes circle, filters the station and zooms to it. It runs for your location (app.js line 665), a metro click andthe search (app.js line 708)
  - app.js lie 830 is the geometry of that circle. It splits the circle between nearby stations so each bit of land belongs to its nearest station, then measures each piece's area in m2
  - line 781 is the one line split. It keeps the part of the shape that is closer to station A than to station B
  - line 880 adds up the area of each kind of land and draws the patches, then makes the donut (line 956) and the "top modes" and "right now" lists it. 

## What I do not yet fully understand 
  - I do not yet fully understand how to connect the donut chart to a larger issue of resistance, which is what I was planning to do in the first place. I wonder if I can show a trend of transit-driven gentrification with the donut chart or in another form, since there are obvious pockets of disconnection in certain areas. I wonder if the morpho-code layout is the best way to show this. I also need to connect land-use data to the basemap so that the slider shows blocks/area instead of the shapes. 

## A3 ai disclosure, written as process
I used Claude Code (Claude Opus 5.5, Anthropic) inside VS Code as a coding assistant for A3. The idea, data sources, notebook pipeline and design decisions are mine. Claude wrote most of the new JavaScript and CSS from my instructions. 

**My process:**
1. Accessibility audit. Lighthouse kept reporting "Touch targets do not have sufficient size or spacing." I asked Claude to diagnose it. It found that the overlapping metro markers were the cause and that Lighthouse was testing a cached copy of my page. It also measured the flagged elements in a headless browser. I decided on the fixes: larger tap areas, round metro dots on desktop, and "M" icons on phones only when zoomed in.
2. Location and search. I asked for a "use my location" feature, a circle around the chosen place, and a métro station search. I asked Claude to propose a plan before changing anything, and I approved it before any code was written. Claude implemented it, and I chose how the desktop view behaves (no Bixi stations until a place is chosen).
3. Phone layout. I asked for the map to fill most of the phone screen, a "More information" tab, and closed panels on first load. Claude built these and tested them at iPhone size.
4. Walking-distance explorer (main A3 feature). I gave Claude a screenshot of the Morphocode Explorer as a reference for layout, colours and type. Claude proposed the design and asked me questions, and I chose:
  - the donut chart shows share of land
  - the circle stays empty until a place is chosen
  - the story text goes in an "About this map" section
  **Claude wrote:**
  - the slider
  - the land split by nearest station (Voronoi cells cut to the circle)
  - the area calculations, the donut chart and the panel
5. Fixes. When Bixi stations stopped being clickable, I reported it and Claude found the cause (one map layer catching all the clicks) and fixed it. I also asked for:
  - lighter patches, so the streets show through
  - the location message to disappear on phones
  - one monospace font everywhere
  - the map to still show the métro if the Bixi file fails
6. Checking. After each change, Claude tested the page in headless Chrome at desktop and phone sizes. It checked for errors, clicked stations and compared the area totals. I reviewed the screenshots and ran Lighthouse and the site on my own phone. I also made some changes myself, including the header colour and moving the STM status section.

  Claude did not generate or change any data, that was all me. 

## Part 3: what I found, and one fix 

| # | What they did (evidence) | What I expected | Severity | Fix it? (yes, later, no) |
|---|---|---|---|---|
| 1 | Looked at the screen and thought they had explored everything on the page, did not realize there was more to look at in the information tab (i.e. the donut scale or the information about the ‘Right now, within 300 m’ legend). They asked “What do the different colours mean? Oh, okay, well the visual hierarchy of this section is not at important as it should be” | For them to be able to find the information naturally. | 3 stopped them completing the task, or led them to a wrong answer | Later.  Move the section up to be more visually important. |
| 2 | Was confused at the radius of the polygons when zoomed in: said “Why are the shapes shaped the way they are?” when looking at a corner of a bixi polygon that was visible even though the station wasn’t there. Said “instead of the walking distance being isochrone they could be random hexagons” | I expected this to be confusing since this is not what I want in the finished product. For time sake, I separated the land into random polygonal-shapes so that I didn’t have to attach land data yet. | 2 Slowed them down. | Later. It’s a large fix since I want to upload land-use data so that there are sections of land are highlighted instead of random polygons. |
| 3 | Tried to find out where they were asked to go, said “im not sure what part of the metro would be closed for my route” | I didn’t think of that because I assumed they would only look at the metro they were at, but if a section of it is closed in the direction they are wishing to go then it makes sense. | 2 Slowed them down | Yes, I would need to add ‘a to b’ group finding |
| 4 | Was looking around on the map and said “the locator box is annoying” | I already had it lasting only 3 seconds before it disappeared, but if you are moving around a lot then it will always be there. I will add a toggle to close. | 1 cosmetic | Later. Add toggle |
| 5 | Looked at the time and was confused. Said “the seconds don’t really matter since they aren’t uploading currently, and the time is off. It should have a ‘last updated’ instead of ‘updated’” | Did not think of that, didn’t notice it myself. | 1 cosmetic | Later, add “last updated” and remove the seconds from the time |
| 6 | Was playing around with the radius and said “I wish I could see further out or the whole island” | I thought of this, I will fix it. | 2 Slowed them down | Later. Will have an option to see the stations on the whole island |
| 7 | On phone confused and said “the ‘more information’ is not so obvious. There is too much on the screen and too much overlapping. The zoom out could have total summary numbers for Bixi stations to have less on the screen” | I thought there might be too much as well. | 2 Slowed them down | Later |
| 8 | Was trying to find the direction and said “I would like to see integrated bike lanes” so that they would navigate their direction on a bike. | Didn’t think of this but it’s a good point | 1 cosmetic | Later |
| 9 | Was looking at the screen and had a hard time reading the information: said “I am colour-blind and have a hard time reading the yellow text at the top bar.” | I would not have noticed that, good point. | 2 Slowed them down | Later |

**Evidence:** Tried to find out where they were asked to go, said “im not sure what part of the metro would be closed for my route to somewhere else.” They found the navigation easy and could find their place well. 

**Severity:** 2. Slowed them down 

**My change:** Finding 3 - I added a “Check a trip” so that you can identify which direction you will go.  The app will also give you directions to that location, and you can choose either the “from” or to” points on the map to see the radius of Bixi stations; the distance slider in the side bar now stays hidden until something is shown. 

**Recheck:** Checked with TA. They got stuck when asked to find the nearest bixi stations from their start/stop point, but then they read the pop-up and it made sense. 

## Before:
No direction, only direct locality from where you are. 
![alt text](screenshots:before.png)
## After:
Direction to where you are going highlighting the issues that might pop up on your route. 
![alt text](screenshots:after.png) 

## What I would test next: 
I would test the radius of the polygons next and integrate land-use data so that the individual plots of the Bixi stations are highlighted instead of random polygons. 

## Next for A4 (early changes): 
- I changed the max view in the scale bar so you can see all of the bixi stations on the island if you want. It now goes past the 1.5km radius (original) and lets you view the entire island. 
- Added the monocode explorer on either side of the direction if someone looks it up. It is now at the "to" location and at the "from" location. A popup should say "See what is waiting at each end. Click the black start dot or the red end dot to see the Bixi bikes and free docks within walking distance." 

## A4 
**What my map remembers:**
- What it remembers and why it suits my reader (one or two sentences) 
  - My map remembers if there are bixi dock problems (broken, always full or empty), Métro elevator or escalator that are out of service, or if there are unsafe or blocked bike routes in the city. It suits my reader because it allows them to see if there are any other disturbances that may affect their trip without relying on the Métro API or "official" forms of information, it is more community based and may highlight other types of alerts. 
- Where it is kept: personal (in the readers own browser, on their devices; nobody else seens it) or shared (firebase, the region your chose, and when you will delete it)
  - My readers points are kept in Firestore, inside my project a4-geog464-rambure. They are not saved in each readers browser because the information is public. 
- How the reader clears it (delete a point, reset view, remove a favourite, or clear the sites data in their browser) 
  - The reader clears their own point by selecting the option to delete it (it gives an option). The reader loses that ability is they change browsers. 
- Which file does the work, and one thing you understand about how it works, in your own words (A4 will ask this) 
  - The memory.js file is the file that does all of the 'remembering' work, and it reads and writes the cloud database. 

## A4 AI disclosure (Claude Code)
I used Claude Code (Claude Opus 5.5) in VS Code for A4. Following my instructions and reference images, it wrote the home page, the métro and bus layers, the movable circle and layer switches, converted STM bus data to GeoJSON, and tested changes in headless Chrome. I chose every feature and reviewed the results.
