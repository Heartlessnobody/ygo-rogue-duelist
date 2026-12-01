package com.shadowrun.game;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.res.AssetFileDescriptor;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.audiofx.LoudnessEnhancer;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.*;
import java.util.*;

/** Game sound in the Android app without audio focus (Discord, 2026-11-28; user 2026-11-30: "whatever it takes to make it
 *  not take priority"). The WebView's audio elements ask Android for audio focus, which pauses YouTube, Spotify and
 *  podcasts. These players use USAGE_GAME and never call requestAudioFocus, so other apps keep playing under the game.
 *  native-audio.js swaps the page's Audio elements for these players; Web Audio effects stay in the WebView (no focus).
 *  Every call runs on one audio thread; the page hears back only "ended", "error" and "pause" (when the app goes to the
 *  background). Files play straight from the APK (stored uncompressed by tools/build_android.py), never decoded in JS.
 *  Low-end phones: at most MAX_PLAYERS prepared players; an idle one is reused for the same file by any voice (the game's
 *  voice pools rotate files), and released after IDLE_MS. */
final class NativeAudio {
    private static final int MAX_PLAYERS = 12;
    /** Discord Dec 1 (random beeping when many sounds overlap): at most this many one-shot sounds play at once; a new
     *  one stops the oldest. Every playing MediaPlayer is its own AudioTrack, and with a LoudnessEnhancer on several of
     *  them a low-end phone's mixer ran out of tracks/time and glitched. Music (looping, or LONG_MS or longer) does not count. */
    private static final int MAX_SOUNDS = 6;
    /** Discord Dec 1: the phone's silent and vibrate modes silence the game's sounds (USAGE_GAME plays on the media
     *  stream, which Android does not mute with the ringer). Music keeps its place at volume 0. */
    private static final boolean QUIET_IN_SILENT_MODE = true;
    private static final long IDLE_MS = 30000;
    private final Context context;
    private final HandlerThread thread = new HandlerThread("Game-audio");
    private final Handler audio;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AudioAttributes attributes = new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_GAME).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build();
    // Audio thread only.
    private final Map<Integer, Voice> voices = new HashMap<>();
    private final List<Player> spare = new ArrayList<>();  // prepared, idle, belonging to no voice
    private float master = 1f;
    private boolean sweeping;
    private boolean silent;  // audio thread only: the ringer is in silent or vibrate mode
    private long starts;     // audio thread only: start order, for stopping the oldest sound
    private volatile WebView web;
    private final AudioManager manager;
    private final BroadcastReceiver ringer = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent intent) { readRinger(); }
    };

    /** One page element. */
    private static final class Voice { Player player; int token; boolean playing, loop, waiting; float volume = 1f, rate = 1f; long used, started; }
    /** One prepared MediaPlayer for one file. */
    private static final class Player { MediaPlayer media; String path; LoudnessEnhancer boost; int boostMb; float rate = 1f; long used; boolean lng; }
    /** A file at least this long is music (or a long voice line): never stopped by MAX_SOUNDS or silent mode. */
    private static final int LONG_MS = 15000;
    private static boolean shortSound(Voice v) { return !v.loop && (v.player == null || !v.player.lng); }

    NativeAudio(Context context, WebView web) {
        this.context = context.getApplicationContext(); this.web = web;
        thread.start(); audio = new Handler(thread.getLooper());
        audio.post(this::clearOldCopies);
        manager = (AudioManager) this.context.getSystemService(Context.AUDIO_SERVICE);
        if (QUIET_IN_SILENT_MODE && manager != null) {
            IntentFilter filter = new IntentFilter(AudioManager.RINGER_MODE_CHANGED_ACTION);
            try {
                if (Build.VERSION.SDK_INT >= 33) this.context.registerReceiver(ringer, filter, Context.RECEIVER_NOT_EXPORTED);
                else this.context.registerReceiver(ringer, filter);
            } catch (RuntimeException ignored) {}
            readRinger();
        }
    }
    private void readRinger() {
        int mode; try { mode = manager.getRingerMode(); } catch (RuntimeException e) { return; }
        final boolean quiet = mode != AudioManager.RINGER_MODE_NORMAL;
        audio.post(() -> {
            if (quiet == silent) return;
            silent = quiet;
            for (Map.Entry<Integer, Voice> e : new ArrayList<>(voices.entrySet())) {
                Voice v = e.getValue(); apply(v);
                if (quiet && v.playing && shortSound(v)) stopSound(e.getKey(), v);
            }
        });
    }

    /** The page's AndroidAudio object. Arguments are checked here; the work runs on the audio thread. */
    final class Bridge {
        /** positionMs 0 or more seeks there; -1 resumes where it paused; below -1, a player released while idle starts
         *  again at -1-positionMs (the page's estimate of where it was). */
        @JavascriptInterface public void play(int id, int token, String path, boolean loop, float volume, float rate, int positionMs) {
            if (!valid(path)) { event(id, token, "error"); return; }
            final float v = gain(volume), r = speed(rate);
            audio.post(() -> start(id, token, path, loop, v, r, positionMs));
        }
        @JavascriptInterface public void pause(int id) { audio.post(() -> pauseVoice(id, false)); }
        @JavascriptInterface public void stop(int id) { audio.post(() -> { Voice v = voices.remove(id); if (v != null) detach(v); }); }
        @JavascriptInterface public void seek(int id, int positionMs) { audio.post(() -> { Voice v = voices.get(id); if (v != null && v.player != null) try { v.player.media.seekTo(Math.max(0, positionMs)); } catch (RuntimeException ignored) {} }); }
        @JavascriptInterface public void setVolume(int id, float volume) { final float v = gain(volume); audio.post(() -> { Voice voice = voices.get(id); if (voice != null) { voice.volume = v; apply(voice); } }); }
        @JavascriptInterface public void setRate(int id, float rate) { final float r = speed(rate); audio.post(() -> { Voice v = voices.get(id); if (v != null) { v.rate = r; if (v.playing) applyRate(v); } }); }
        /** Master Volume, or 0 while every sound slider is at 0. */
        @JavascriptInterface public void setMaster(float level) { final float m = Float.isNaN(level) ? 0f : Math.max(0f, Math.min(1f, level)); audio.post(() -> { master = m; for (Voice v : voices.values()) apply(v); }); }
    }

    /** A sound's level may exceed 1: quiet files carry a measured boost (audio-gains.js), as in the WebView's gain nodes. */
    private static float gain(float value) { return Float.isNaN(value) ? 0f : Math.max(0f, Math.min(4f, value)); }
    private static float speed(float value) { return Float.isNaN(value) ? 1f : Math.max(.5f, Math.min(2f, value)); }
    /** Only the game's own audio files, relative to the bundled web folder. */
    static boolean valid(String path) {
        return path != null && path.length() <= 200 && path.matches("[A-Za-z0-9_][A-Za-z0-9 _./()'+-]*\\.(wav|mp3|m4a|ogg)")
            && !path.contains("..") && !path.contains("//");
    }

    private void start(int id, int token, String path, boolean loop, float volume, float rate, int position) {
        Voice v = voices.get(id);
        if (v == null) { v = new Voice(); voices.put(id, v); }
        if (!loop) capSounds(id);
        v.token = token; v.volume = volume; v.rate = rate; v.used = SystemClock.uptimeMillis(); v.loop = loop; v.waiting = false;
        boolean fresh = false;
        if (v.player == null || !path.equals(v.player.path)) {
            detach(v);
            Player p = takeSpare(path);
            if (p == null) { p = open(path); fresh = true; }
            if (p == null) { voices.remove(id); event(id, token, "error"); return; }
            attach(id, v, p);
            if (!fresh && position < 0) position = 0;  // another voice's player: never resume its position
        }
        // Silent mode: a short sound is not played at all (it "ends" at once). Music runs on at volume 0: the menu music
        // is a playlist of non-looping tracks that moves on at "ended", so it must not end early.
        if (silent && !v.loop && !v.player.lng) { detach(v); voices.remove(id); event(id, token, "ended"); trim(); return; }
        int seek = position > 0 || (position == 0 && !fresh) ? position : position < -1 && fresh ? -position - 1 : -1;
        v.playing = true; v.started = ++starts;
        try {
            MediaPlayer m = v.player.media;
            m.setLooping(loop); apply(v);
            if (seek >= 0) {
                // Discord Dec 1: seekTo is asynchronous, and start() right after it could play a few milliseconds of
                // where a reused player stopped (heard as a blip when sounds overlap). Start once the seek is done.
                v.waiting = true;
                final Voice mine = v; final Player owner = v.player; final int tok = token;
                Runnable go = () -> { if (mine.waiting && mine.token == tok && mine.player == owner && voices.get(id) == mine) { mine.waiting = false; begin(id, mine); } };
                m.setOnSeekCompleteListener(mp -> go.run());
                m.seekTo(seek);
                audio.postDelayed(go, 250);  // some players never report a seek to where they already are
            } else begin(id, v);
        } catch (RuntimeException error) {
            Player broken = v.player; v.player = null; v.playing = v.waiting = false; release(broken); voices.remove(id); event(id, token, "error"); return;
        }
        trim();
    }
    private void begin(int id, Voice v) {
        try { v.player.media.start(); applyRate(v); }
        catch (RuntimeException error) { Player broken = v.player; v.player = null; v.playing = false; if (broken != null) { spare.remove(broken); release(broken); } voices.remove(id); event(id, v.token, "error"); }
    }
    /** Keeps fewer than MAX_SOUNDS one-shot sounds playing before another starts: the oldest stops and its page
     *  element hears "ended", as if it had finished. */
    private void capSounds(int except) {
        while (true) {
            int count = 0; Map.Entry<Integer, Voice> oldest = null;
            for (Map.Entry<Integer, Voice> e : voices.entrySet()) {
                Voice v = e.getValue();
                if (e.getKey() == except || !v.playing || !shortSound(v)) continue;
                count++; if (oldest == null || v.started < oldest.getValue().started) oldest = e;
            }
            if (count < MAX_SOUNDS || oldest == null) return;
            stopSound(oldest.getKey(), oldest.getValue());
        }
    }
    private void stopSound(int id, Voice v) {
        v.waiting = false;
        if (v.player != null) try { if (v.player.media.isPlaying()) v.player.media.pause(); } catch (RuntimeException ignored) {}
        v.playing = false; v.used = SystemClock.uptimeMillis(); if (v.player != null) v.player.used = v.used;
        event(id, v.token, "ended");
    }

    private Player open(String path) {
        MediaPlayer m = new MediaPlayer();
        try {
            m.setAudioAttributes(attributes);
            AssetFileDescriptor fd = null;
            try { fd = context.getAssets().openFd("web/" + path); }
            catch (IOException compressed) { /* not stored uncompressed: play a copy from the cache */ }
            if (fd != null) try { m.setDataSource(fd); } finally { fd.close(); }
            else m.setDataSource(copy(path).getAbsolutePath());
            m.prepare();
            Player p = new Player(); p.media = m; p.path = path; p.used = SystemClock.uptimeMillis();
            try { p.lng = m.getDuration() >= LONG_MS; } catch (RuntimeException ignored) {}
            scheduleSweep();
            return p;
        } catch (IOException | RuntimeException error) {
            android.util.Log.i("GameAudio", "Could not open " + path + ": " + error.getMessage());
            m.release(); return null;
        }
    }
    private void attach(int id, Voice v, Player p) {
        v.player = p;
        final Player mine = p;
        p.media.setOnCompletionListener(mp -> {
            Voice now = voices.get(id);
            if (now == null || now.player != mine || mp.isLooping()) return;
            now.playing = false; now.used = mine.used = SystemClock.uptimeMillis(); event(id, now.token, "ended");
        });
        p.media.setOnErrorListener((mp, what, extra) -> {
            android.util.Log.i("GameAudio", "Player error " + what + "/" + extra + " " + mine.path);
            Voice now = voices.get(id);
            if (now != null && now.player == mine) { now.player = null; voices.remove(id); event(id, now.token, "error"); }
            spare.remove(mine); release(mine);
            return true;
        });
    }
    /** The voice lets go of its player; an idle prepared player waits for the next voice that plays the same file. */
    private void detach(Voice v) {
        Player p = v.player; v.player = null; v.playing = false; v.waiting = false;
        if (p == null) return;
        try { if (p.media.isPlaying()) p.media.pause(); p.media.setOnCompletionListener(null); p.media.setOnErrorListener(null); p.media.setOnSeekCompleteListener(null); }
        catch (RuntimeException error) { release(p); return; }
        p.used = SystemClock.uptimeMillis(); spare.add(p);
    }
    private Player takeSpare(String path) {
        for (int i = spare.size() - 1; i >= 0; i--) if (spare.get(i).path.equals(path)) return spare.remove(i);
        return null;
    }

    private File copies() { return new File(context.getCacheDir(), "game-audio-" + installedAt()); }
    private long installedAt() { try { return context.getPackageManager().getPackageInfo(context.getPackageName(), 0).lastUpdateTime; } catch (Exception e) { return 0; } }
    /** Fallback for an audio file stored compressed in the APK: copied once per installed version, then played from disk. */
    private File copy(String path) throws IOException {
        File file = new File(copies(), path);
        if (file.isFile()) return file;
        File folder = file.getParentFile();
        if (folder == null || (!folder.isDirectory() && !folder.mkdirs())) throw new IOException("No audio cache folder");
        File part = new File(folder, file.getName() + ".part");
        try (InputStream in = context.getAssets().open("web/" + path); OutputStream out = new FileOutputStream(part)) {
            byte[] buf = new byte[65536]; int n; while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
        }
        if (!part.renameTo(file)) { part.delete(); throw new IOException("Could not keep the audio copy"); }
        return file;
    }
    private void clearOldCopies() {
        File[] old = context.getCacheDir().listFiles((dir, name) -> name.startsWith("game-audio-"));
        File current = copies();
        if (old != null) for (File f : old) if (!f.equals(current)) delete(f);
    }
    private static void delete(File f) { File[] inner = f.listFiles(); if (inner != null) for (File i : inner) delete(i); f.delete(); }

    private void apply(Voice v) {
        Player p = v.player;
        if (p == null) return;
        float level = silent ? 0f : v.volume * master, base = Math.min(1f, level);
        try { p.media.setVolume(base, base); } catch (RuntimeException ignored) {}
        // Above full volume, a LoudnessEnhancer (it limits peaks, like the WebView's compressor) adds the rest.
        int mb = level > 1.01f ? Math.round(2000f * (float) Math.log10(level)) : 0;
        if (mb == p.boostMb) return;
        p.boostMb = mb;
        try {
            if (mb > 0) { if (p.boost == null) p.boost = new LoudnessEnhancer(p.media.getAudioSessionId()); p.boost.setTargetGain(mb); p.boost.setEnabled(true); }
            else if (p.boost != null) p.boost.setEnabled(false);
        } catch (RuntimeException unavailable) { if (p.boost != null) p.boost.release(); p.boost = null; }
    }
    private void applyRate(Voice v) {
        Player p = v.player;
        if (p == null || Math.abs(v.rate - p.rate) < .001f) return;
        try { p.media.setPlaybackParams(p.media.getPlaybackParams().setSpeed(v.rate)); p.rate = v.rate; }
        catch (RuntimeException ignored) {}
    }
    private void pauseVoice(int id, boolean tell) {
        Voice v = voices.get(id);
        if (v == null || !v.playing || v.player == null) return;
        v.waiting = false;
        try { if (v.player.media.isPlaying()) v.player.media.pause(); } catch (RuntimeException ignored) {}
        v.playing = false; v.used = v.player.used = SystemClock.uptimeMillis();
        if (tell) event(id, v.token, "pause");
    }
    private static void release(Player p) {
        if (p.boost != null) { try { p.boost.release(); } catch (RuntimeException ignored) {} }
        try { p.media.release(); } catch (RuntimeException ignored) {}
        p.boost = null;
    }
    /** Keeps at most MAX_PLAYERS prepared players: spare ones go first, then the longest-idle voice's; playing ones stay. */
    private void trim() {
        int count = spare.size(); for (Voice v : voices.values()) if (v.player != null) count++;
        while (count > MAX_PLAYERS) {
            if (!spare.isEmpty()) {
                Player oldest = spare.get(0); for (Player p : spare) if (p.used < oldest.used) oldest = p;
                spare.remove(oldest); release(oldest); count--; continue;
            }
            Map.Entry<Integer, Voice> oldest = null;
            for (Map.Entry<Integer, Voice> e : voices.entrySet()) { Voice v = e.getValue(); if (v.player != null && !v.playing && (oldest == null || v.used < oldest.getValue().used)) oldest = e; }
            if (oldest == null) return;
            Player p = oldest.getValue().player; oldest.getValue().player = null; release(p); voices.remove(oldest.getKey()); count--;
        }
    }
    private void scheduleSweep() { if (!sweeping) { sweeping = true; audio.postDelayed(this::sweep, 15000); } }
    private void sweep() {
        sweeping = false; long now = SystemClock.uptimeMillis(); boolean any = false;
        for (Iterator<Voice> it = voices.values().iterator(); it.hasNext(); ) {
            Voice v = it.next();
            if (!v.playing && now - v.used > IDLE_MS) { if (v.player != null) release(v.player); v.player = null; it.remove(); }
            else if (v.player != null) any = true;
        }
        for (Iterator<Player> it = spare.iterator(); it.hasNext(); ) {
            Player p = it.next();
            if (now - p.used > IDLE_MS) { release(p); it.remove(); } else any = true;
        }
        if (any) scheduleSweep();
    }
    private void event(int id, int token, String type) {
        main.post(() -> { WebView w = web; if (w != null) w.evaluateJavascript("window.__androidAudio&&window.__androidAudio(" + id + "," + token + ",'" + type + "')", null); });
    }

    /** The app went to the background: everything stops, and the page hears which players stopped. */
    void pauseAll() { audio.post(() -> { for (Integer id : new ArrayList<>(voices.keySet())) pauseVoice(id, true); }); }
    void destroy() {
        web = null;
        if (QUIET_IN_SILENT_MODE && manager != null) try { context.unregisterReceiver(ringer); } catch (RuntimeException ignored) {}
        audio.post(() -> {
            for (Voice v : voices.values()) if (v.player != null) release(v.player);
            for (Player p : spare) release(p);
            voices.clear(); spare.clear(); thread.quitSafely();
        });
    }
}
