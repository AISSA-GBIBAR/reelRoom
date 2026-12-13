# Reelroom

Double-click **Reelroom** on the Windows desktop. Select **Add video folder** and choose a folder. Repeat for other drives or folders. The first scan generates thumbnails in the background and can take time for a large collection.

## Using your library

- Click a movie or clip to play it in Reelroom. For TV, open a series and season, then choose an episode. To use your Windows player, change **Settings → Open videos in** and save.
- Type in the search box. Use ↑, ↓ and Enter to select a suggestion, or browse the matching cards. Escape closes suggestions.
- Click the pencil to change a title, category, year, episode details or cover. On a series card, the pencil edits a representative episode. The whole-series checkbox applies the cover to current episodes. Edit individual episodes inside the series. Changes stay in the library database.
- Use **Refresh** after adding or moving files. The desktop shortcut also checks for changes. If an external drive is offline, reconnect it and refresh. Removing a folder in Settings stops showing its files unless another selected folder includes them.
- Close the tab to leave the local service available. Choose **Settings → Stop Reelroom** to quit. Relaunch with the shortcut.

## Watching in Reelroom

**View all** includes a separate section for unavailable files and their saved covers. On Home, the divider at the end of a row opens that section. Reconnecting a drive and refreshing restores playback. A **versions** badge opens the matching files and their paths. Deleting a version permanently removes the selected file after confirmation. Recognized film collections show your copies in release order. IMDb scores include the vote count when available.

The × on a Continue Watching card hides it from that shelf. Opening the video again resumes from the saved position. The gear in the player controls the skip interval, playback speed, audio track, sound mode and subtitle appearance. **Video and audio information** lists the streams detected in the source file.

Hover over the timeline to preview a frame and click to seek. The clock shows elapsed time, full length and time remaining. The skip buttons and left/right arrow keys move five seconds by default. Change the interval in Settings. Press **F** to enter or leave fullscreen and **C** to toggle captions. Use the padlock to lock or unlock the controls.

**Next** opens the following local episode or movie. The bottom-center **Up next** arrow pauses playback while you browse covers. Closing the shelf restores the previous play or pause state. Closing a video saves its position. Movie and episode covers display **Resume** with the timestamp or **Completed** after playback reaches the end.

Open **Subtitles** to search SubDL or upload an SRT, VTT, ASS or SSA file. Arabic is the default language. Change it in Settings. On opening a movie or episode, Reelroom checks for a saved selection and a matching language file beside the video, then searches SubDL. Automatic downloads require a matching release filename. For other versions, select a result manually. Adjust caption size, color, background, opacity and width in the player settings. **Earlier** and **Later** shift the current track by half a second by default. The step is adjustable, and Reelroom remembers the offset for that file and language.

SubDL receives the title or IMDb ID and the season and episode numbers for TV. Its API key and selected subtitle cues are stored locally. Saved subtitles and uploaded files work offline.

Playback uses the browser decoder when possible. With **Original mix**, the player keeps compatible audio untouched, including while converting the picture. For other tracks it prefers lossless FLAC when supported, with high-bitrate AAC as a fallback. Conversion retains the source channel layout where the codec supports it. The speakers, Windows sound configuration and browser determine the channels you hear. Converting object-based audio can lose its spatial metadata. HDR output depends on browser, codec and screen support. Software conversion tone-maps supported HDR material to SDR.

The top-right **Info** button shows the source streams and how the current audio is delivered. The transparent controls along the bottom move between titles, skip by your chosen interval and play or pause. **Subtitle appearance** pauses the video and shows a live sample of the selected colors, background opacity, width and size. Closing the preview restores the previous playback state.

## Find torrents

Open **Find torrents** to browse trending and top titles. The genre selector ranks the current genre catalogue by IMDb score. Choose a poster or type a title and use the arrow keys and Enter to select a suggestion. Clear the field to return to browsing.

TV searches list all seasons and episodes, including specials. Filter by season or episode, then expand an episode to compare releases. Reelroom checks the wider Torrentio index for TV and checks YTS and indexed YTS and TorrentGalaxy releases for movies. Missing peer counts or dates appear as **Unlisted**. Pack descriptions come from release names. The file size on a TV result can refer to the selected episode. **Episode magnet** passes its file index when available. **Full pack magnet** sends the entire torrent. Your Windows client controls file selection, destination and automatic start. Add its download folder to Reelroom to index completed videos.

## Covers and privacy

Episodes use an episode still from TMDB or a frame from the local episode. The series poster appears on the series card. Hover over a local cover or focus it with the keyboard to reveal the play icon.

Home tracks the movies and episodes you open in Reelroom. PotPlayer can resume from a saved position when its window displays the video filename. Other Windows players use their own resume settings. Mark a title as watched to finish it. After a completed episode, Home offers the next available episode in your library. With no viewing history, Home suggests a local title.

Four discovery shelves open titles on IMDb. Trending and recent releases refresh daily on a library scan. The all-time lists refresh weekly. Each shelf shows its source and update date. If IMDb's chart pages are unavailable, Reelroom ranks movies and series using IMDb ratings with at least 25,000 votes. This uses IMDb's streamed title catalogue, about 230 MB for an update. Trending can use growth in IMDb votes across two recent snapshots, or TMDB's weekly list. TMDB supplies recent premieres when IMDb release listings are unavailable. Saved lists and artwork work offline.

Use the left and right arrows beside each home-page row to scroll through its cards. A dimmed arrow means you have reached that end.

IMDb badges link directly to the matching movie, series, or episode in a new tab. Reelroom gets title IDs through TMDB and scores from the [IMDb non-commercial ratings dataset](https://developer.imdb.com/non-commercial-datasets/), intended for personal use. It caches the compressed snapshot locally and checks its age during scans. IMDb receives no list of your titles. A missing match or score never falls back to a TMDB score. For ambiguous movie titles, Reelroom can compare the local runtime with TMDB's runtimes.

Without credentials, Reelroom uses saved covers and local frames. For online posters, enter a [TMDB API key or read access token](https://www.themoviedb.org/settings/api) in the sliders menu at the top right. Saving starts a refresh. You can also set TMDB_API_KEY before launching. The saved key is plain text in the local database.

TMDB receives inferred movie or series titles and movie years. Check classifications before enabling lookup if you have private filenames. The app does not upload videos or send full paths. This product uses the TMDB API but is not endorsed or certified by TMDB.

Recognition uses naming patterns. For example, Movies/Arrival (2016).mkv and Café/Season 1/Café.S01E02.Pilot.mp4 are easy to identify. Plain filenames may need manual categorization. Ambiguous poster matches keep a local frame. Unreadable videos get a title card. Reparse-point subfolders are skipped to avoid loops. Renames preserve edits when Windows supplies a stable file identity. Cross-drive moves may require correcting details again.

## Setup and storage

Keep the project folder in place. To reinstall or move it, stop the service, install Windows Python 3.10+ with Tk and pip, and double-click Install.cmd. Setup needs internet for missing packages. The imageio-ffmpeg package supplies FFmpeg. No separate web server is required.

The app listens only on 127.0.0.1 port 48372. The database, cached images and app.log are in %LOCALAPPDATA%\Reelroom. Stop the service before backing up this folder. Removed entries and artwork are retained for reconnection. If a video fails to launch, check its Windows default app and whether the drive is connected.

## Developer checks

With Google Chrome installed, run `python -m pip install playwright`, then `python verify.py` and `python verify_player.py`. These checks use temporary libraries and generated videos. They cover scanning, Windows playback dispatch, browser playback, HDR conversion, subtitle selection and viewing history.

