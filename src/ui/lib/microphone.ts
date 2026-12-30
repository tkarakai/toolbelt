// The microphone and the audio context a voice conversation runs on (voice.ts holds the session).
let ctx: AudioContext | null = null;
export function audio(): AudioContext {
	if (!ctx || ctx.state === "closed") ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)({ latencyHint: "interactive" });
	return ctx;
}
/**
 * A new context in place of the last one. An iPhone that locked or put the page away can leave a
 * context that says it's running and processes nothing: no microphone, no sound, and `resume()`
 * changes nothing. So a conversation never starts on an old one.
 */
function freshAudio(): AudioContext {
	const old = ctx;
	ctx = null;
	if (old && old.state !== "closed") void old.close().catch(() => {});
	return audio();
}

// Low-pass, resample to 16 kHz and post 20 ms frames of Float32 with their RMS (from the lab).
const WORKLET = `class Capture16k extends AudioWorkletProcessor{constructor(){super();this.ratio=sampleRate/16000;const taps=31,fc=7200/sampleRate;this.fir=new Float32Array(taps);let sum=0;for(let i=0;i<taps;i++){const n=i-(taps-1)/2;const s=n===0?2*fc:Math.sin(2*Math.PI*fc*n)/(Math.PI*n);this.fir[i]=s*(0.54-0.46*Math.cos((2*Math.PI*i)/(taps-1)));sum+=this.fir[i]}for(let i=0;i<taps;i++)this.fir[i]/=sum;this.hist=new Float32Array(taps);this.hi=0;this.filtered=[];this.pos=0;this.out=new Float32Array(320);this.oi=0}process(inputs){const ch=inputs[0]&&inputs[0][0];if(!ch)return true;const taps=this.fir.length;for(let i=0;i<ch.length;i++){this.hist[this.hi]=ch[i];this.hi=(this.hi+1)%taps;let a=0;for(let k=0;k<taps;k++)a+=this.fir[k]*this.hist[(this.hi+k)%taps];this.filtered.push(a)}while(this.pos+1<this.filtered.length){const i=Math.floor(this.pos),f=this.pos-i;this.out[this.oi++]=this.filtered[i]*(1-f)+this.filtered[i+1]*f;this.pos+=this.ratio;if(this.oi===this.out.length){let e=0;for(let j=0;j<this.out.length;j++)e+=this.out[j]*this.out[j];this.port.postMessage({frame:this.out.slice(0),rms:Math.sqrt(e/this.out.length)});this.oi=0}}const d=Math.floor(this.pos);if(d>0){this.filtered.splice(0,d);this.pos-=d}return true}}registerProcessor("capture-16k",Capture16k);`;
let workletUrl: string | null = null;

export type Mic = { close(): void; mute(on: boolean): void };
/** An unprompted start (the voice link) that the browser lets go only after a tap. */
export class NeedsTap extends Error {}
/** Waits for a promise to settle, at most `ms`. */
const settles = (p: Promise<unknown>, ms: number) => Promise.race([p.catch(() => {}), new Promise<void>((r) => setTimeout(r, ms))]);
export async function openMic(onFrame: (frame: Float32Array, rms: number) => void, onEnded: () => void, unprompted: boolean): Promise<Mic> {
	const c = freshAudio();
	// Called before anything awaits, so a tap's gesture reaches it. Without a tap a browser leaves
	// the promise pending, so an unprompted start doesn't wait for it here.
	const resumed = c.resume();
	if (unprompted) resumed.catch(() => {});
	else await resumed;
	const supported = navigator.mediaDevices?.getSupportedConstraints?.() as (MediaTrackSupportedConstraints & { voiceIsolation?: boolean }) | undefined;
	if (!navigator.mediaDevices?.getUserMedia) throw new Error("unavailable");
	const stream = await navigator.mediaDevices.getUserMedia({
		audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, ...(supported?.voiceIsolation ? { voiceIsolation: true } : {}) } as MediaTrackConstraints,
	});
	// WebKit lets Web Audio start once the page captures the microphone (webkit.org/b/180680), so
	// the answer can play without a tap; where it can't, the person taps once.
	if (unprompted && c.state !== "running") {
		await settles(c.resume(), 1500);
		if ((c.state as AudioContextState) !== "running") {
			stream.getTracks().forEach((t) => t.stop());
			throw new NeedsTap();
		}
	}
	workletUrl ??= URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
	await c.audioWorklet.addModule(workletUrl);
	const src = c.createMediaStreamSource(stream);
	const node = new AudioWorkletNode(c, "capture-16k");
	node.port.onmessage = (e: MessageEvent<{ frame: Float32Array; rms: number }>) => onFrame(e.data.frame, e.data.rms);
	src.connect(node);
	// Keep the graph pulling without making a sound.
	const mute = c.createGain();
	mute.gain.value = 0;
	node.connect(mute).connect(c.destination);
	const track = stream.getAudioTracks()[0];
	track?.addEventListener("ended", onEnded);
	return {
		// A disabled track delivers silence and lets the system's microphone indicator go out.
		mute(on) {
			if (track) track.enabled = !on;
		},
		close() {
			track?.removeEventListener("ended", onEnded);
			try {
				src.disconnect();
				node.disconnect();
				mute.disconnect();
			} catch {}
			stream.getTracks().forEach((t) => t.stop());
		},
	};
}

/** No frame from an open microphone for this long: its audio has stopped (they come every 20 ms). */
export const STALLED_MS = 2000;
/** The watch itself wasn't run for this long (a page in the background, a sleeping Mac): what it missed says nothing. */
const PAUSED_MS = 500;

/**
 * Notices an open microphone that delivers nothing. `check` runs on the conversation's timer and
 * says what to do: `reopen` it the first time, `give-up` when it's still silent after that. Sound
 * arriving starts it over.
 */
export class MicWatch {
	private heardAt: number;
	private checkedAt: number;
	private reopened = false;
	constructor(private readonly now: () => number = () => performance.now()) {
		this.heardAt = this.checkedAt = now();
	}
	/** A frame arrived. */
	frame() {
		this.heardAt = this.now();
		this.reopened = false;
	}
	/** The microphone was opened again, or unmuted: it gets the full time to deliver. */
	restart() {
		this.heardAt = this.checkedAt = this.now();
	}
	/** `paused`: muted, or being opened, when no sound is expected. */
	check(paused: boolean): "reopen" | "give-up" | null {
		const now = this.now();
		if (paused || now - this.checkedAt > PAUSED_MS) this.heardAt = now;
		this.checkedAt = now;
		if (now - this.heardAt < STALLED_MS) return null;
		this.heardAt = now;
		if (this.reopened) return "give-up";
		this.reopened = true;
		return "reopen";
	}
}
