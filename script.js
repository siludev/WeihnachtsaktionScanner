// Weihnachtsaktion 2026 – Nummern als Text mit führenden Nullen
const gültigeGewinnnummern = [
    "010235", "031901", "096334", "154436", "165071", "187627",
    "222865", "237368", "341779", "359324", "387629", "481261",
    "493210", "525381", "589146", "596065", "690241", "691832",
    "705397", "773616", "780565", "830292", "898291", "903665"
];

const gültigeEndziffern = [
    "087", "138", "247", "316", "464", "563", "618", "725", "888", "947"
];

const get = id => document.getElementById(id);
const video = get('preview'), frame = get('frame'), input = get('number');
const camera = get('camera'), hint = get('status'), result = get('result'), digits = get('digits'), photo = get('photo');
const canvas = document.createElement('canvas');
canvas.width = 660;
canvas.height = 150;
const ctx = canvas.getContext('2d',{willReadFrequently:true});
const valid = /^\d{5,7}$/;
let session, engine, library, previous = '';
const shot = document.createElement('canvas');
const scene = shot.getContext('2d');

function clearResult() {
    result.replaceChildren();
    frame.parentElement.removeAttribute('data-outcome');
}

function check(n, automatic = false) {
    clearResult();
    input.value = n;
    const main = gültigeGewinnnummern.includes(n);
    const suffix = n.slice(-3);
    const series = gültigeEndziffern.includes(suffix);
    const outcome = main || series ? 'win' : 'miss';
    const title = document.createElement('strong');
    title.textContent = main || series ? '✓ Treffer!' : '✕ Kein Treffer';
    const detail = main ? 'Hauptpreis' : series ? '5 € Serientreffer · Endung ' + suffix : '';
    result.className = outcome;
    result.append(title, [automatic ? '' : 'Eingabe ' + n, detail].filter(Boolean).join(' · '));
    if (automatic) {
        frame.parentElement.dataset.outcome = outcome;
        hint.textContent = 'Fürs nächste Los hier tippen';
    }
    result.scrollIntoView({block:'nearest'});
}

function stop(message = previous ? 'Letzter Scan' : 'Kamera aus') {
    clearTimeout(session?.timer);
    session = null;
    video.srcObject?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    frame.parentElement.classList.remove('live');
    photo.hidden = !previous;
    digits.textContent = previous;
    camera.ariaLabel = camera.title = previous ? 'Nächstes Los scannen' : 'Kamera starten';
    hint.textContent = message;
}

function loadEngine() {
    if (!library) library = new Promise((resolve,reject) => {
        const script = document.createElement('script');
        script.src = 'ocr.js';
        script.onload = resolve;
        script.onerror = () => { library = null; reject(new Error('OCR')); };
        document.head.append(script);
    });
    return library.then(async () => {
        const worker = await createScanner();
        await worker.setParameters({tessedit_char_whitelist:'0123456789', tessedit_pageseg_mode:'7'});
        return worker;
    });
}

function failOCR(current) {
    if (session !== current) return;
    engine?.then(w => w.terminate()).catch(() => {});
    engine = null;
    stop('Scan fehlgeschlagen. Bitte erneut versuchen.');
}

// Im oberen Drittel liegt der Strich einer 5 links, der einer 3 rechts.
// Die gedruckte 3 auf dem Los hat eine nach links abfallende Diagonale.
function strokeSide({x0,y0,x1,y1}) {
    const w=x1-x0, h=y1-y0;
    if (w<8 || h<15 || w>h*1.25) return '';
    const pixels=ctx.getImageData(x0,y0,w,h).data;
    const gray=new Uint8Array(w*h);
    const hist=new Uint32Array(256);
    for(let i=0;i<gray.length;i++) {
        gray[i]=(pixels[4*i]+2*pixels[4*i+1]+pixels[4*i+2])/4;
        hist[gray[i]]++;
    }
    function percentile(f) {
        let count=0;
        return hist.findIndex(v=>(count+=v)>=gray.length*f);
    }
    const ink=percentile(.1), paper=percentile(.9);
    if(paper-ink<35) return '';
    const threshold=(ink+paper)/2;
    // Drei schmale Streifen unter dem oberen Balken aus demselben Bild.
    function center(from,to) {
        let sum=0,count=0;
        for(let y=Math.round(h*from);y<Math.round(h*to);y++) {
            for(let x=0;x<w;x++) {
                if(gray[y*w+x]>threshold) continue;
                sum+=x+.5;
                count++;
            }
        }
        const density=count/(w*h*(to-from));
        return density>.06 && density<.62 ? sum/(count*w) : NaN;
    }
    const a=center(.16,.23), b=center(.24,.30), c=center(.31,.38);
    if(w>=14 && h>=24 && a>.61 && b>.42 && c>.22 && c<.65 &&
       a-b>.045 && b-c>.045 && a-c>.17 && a-c<.55 &&
       Math.abs(a+c-2*b)<.15) return 'diagonal';
    if(b<.38 && a<.45 && c<.45) return '5';
    if(b>.51 && c>.48) return '3';
    return '';
}

function readNumber(data,raw) {
    if (!/[35]/.test(raw)) return {number:raw, unsure:false};
    const symbols=(data.blocks||[]).flatMap(b=>b.paragraphs)
        .flatMap(p=>p.lines).flatMap(l=>l.words).flatMap(w=>w.symbols)
        .filter(s=>/^\d$/.test(s.text));
    if (symbols.map(s=>s.text).join('')!==raw) return {number:raw,unsure:true};
    let unsure=false;
    const number=symbols.map(s=>{
        if (!/[35]/.test(s.text)) return s.text;
        const shape=strokeSide(s.bbox);
        if (shape==='diagonal') return '3';
        if (shape!==s.text || s.confidence<85) unsure=true;
        return s.text;
    }).join('');
    return {number,unsure};
}

// Unabhängig vom OCR-Text die gedruckten Zeichen im selben Bild zählen.
// Der Rand außerhalb des Rahmens deckt links/rechts fehlende Ziffern auf.
const strip = document.createElement('canvas');
strip.width = 820;
strip.height = 150;
const stripCtx = strip.getContext('2d',{willReadFrequently:true});

function completeLine(data,raw) {
    const symbols=(data.blocks||[]).flatMap(b=>b.paragraphs)
        .flatMap(p=>p.lines).flatMap(l=>l.words).flatMap(w=>w.symbols)
        .filter(s=>/^\d$/.test(s.text));
    if (symbols.map(s=>s.text).join('')!==raw || !valid.test(raw)) return false;
    const boxes=symbols.map(s=>s.bbox);
    const heights=boxes.map(b=>b.y1-b.y0).sort((a,b)=>a-b);
    const height=heights[Math.floor(heights.length/2)];
    if (height<24 || boxes.some(b=> b.y0<4 || b.y1>146 || b.x0<10 || b.x1>650 ||
        b.y1-b.y0<height*.68 || b.y1-b.y0>height*1.35 || b.x1-b.x0>height*1.15)) return false;

    const top=Math.min(...boxes.map(b=>b.y0));
    const bottom=Math.max(...boxes.map(b=>b.y1));
    if (bottom-top>height*1.45) return false;
    const width=strip.width;
    const rgba=stripCtx.getImageData(0,top,width,bottom-top).data;
    const gray=new Uint8Array(rgba.length/4);
    const hist=new Uint32Array(256);
    for(let i=0;i<gray.length;i++) {
        gray[i]=(rgba[4*i]+2*rgba[4*i+1]+rgba[4*i+2])/4;
        hist[gray[i]]++;
    }
    function level(q) {
        let sum=0;
        return hist.findIndex(x=>(sum+=x)>=gray.length*q);
    }
    const ink=level(.04),paper=level(.8);
    if(paper-ink<40) return false;
    const columns=new Uint16Array(width);
    for(let i=0;i<gray.length;i++) {
        if(gray[i]<(ink+paper)/2) columns[i%width]++;
    }
    const groups=[];
    for(let x=0;x<width;x++) {
        if(columns[x]<height*.085) continue;
        const last=groups[groups.length-1];
        if(last && x-last.end<=Math.max(1,height*.025)) last.end=x;
        else groups.push({start:x,end:x});
    }
    const marks=groups.filter(g=>g.end-g.start+1>=height*.06);
    if(marks.length!==raw.length) return false;
    const centers=marks.map(g=>(g.start+g.end)/2-80);
    const pitch=(centers.at(-1)-centers[0])/(centers.length-1);
    return boxes.every((b,i)=>{
        const offset=Math.abs(centers[i]-(b.x0+b.x1)/2);
        const gap=i ? centers[i]-centers[i-1] : pitch;
        return offset<height*.23 && gap>pitch*.63 && gap<pitch*1.42;
    });
}

// Zusätzlicher Rand für leicht versetzte Nummern und die Linien des Loses.
const area=document.createElement('canvas');
area.width=820;
area.height=210;
const areaCtx=area.getContext('2d',{willReadFrequently:true});

// Papierhelligkeit spaltenweise schätzen, damit Schatten nicht als Ziffer zählen.
const balanced=document.createElement('canvas');
balanced.width=area.width;
balanced.height=area.height;
const balanceCtx=balanced.getContext('2d');
const samples=new Int32Array(area.width*area.height);
const bins=new Uint32Array(512);
function balanceLine(image) {
    const {width:w,height:h,data:p}=image;
    const hist=new Uint16Array(256);
    let count=0;
    for(let x=0;x<w;x++){
        hist.fill(0);
        for(let i=x*4;i<p.length;i+=w*4) {
            const v=(p[i]+2*p[i+1]+p[i+2])>>2;
            p[i]=v;
            hist[v]++;
        }
        let bg=255,n=0;
        while(bg>0 && (n+=hist[bg])<h*.16) bg--;
        const gain=290/Math.max(55,bg);
        for(let y=0;y<h;y++){
            const i=(y*w+x)*4;
            const value=255-(bg-p[i])*gain;
            p[i]=p[i+1]=p[i+2]=value;
            if(value<145 && !(x%3) && !(y%2)) samples[count++]=y*w+x;
        }
    }
    // Parallele Linien und Ziffern ergeben waagrecht die schärfste Projektion.
    if(count<80) return 0;
    let best=0, angle=0;
    for(let step=-12;step<=12;step++) {
        const slope=step*.015;
        bins.fill(0);
        for(let j=0;j<count;j++){
            const k=samples[j];
            const row=(k/w|0)-slope*(k%w-w/2);
            bins[Math.round(row)+100]++;
        }
        let score=0;
        for(let i=1;i<bins.length;i++) score+=(bins[i]+bins[i-1])**2;
        if(score>best){best=score;angle=Math.atan(slope);}
    }
    return angle;
}

function prepareLine() {
    const {width,height}=area;
    const image=areaCtx.getImageData(0,0,width,height);
    const angle=balanceLine(image);
    balanceCtx.putImageData(image,0,0);
    areaCtx.save();
    areaCtx.fillStyle='white';
    areaCtx.fillRect(0,0,width,height);
    areaCtx.translate(width/2,height/2);
    areaCtx.rotate(-angle);
    areaCtx.drawImage(balanced,-width/2,-height/2);
    areaCtx.restore();
    const rgba=areaCtx.getImageData(0,0,width,height).data;
    const gray=new Uint8Array(width*height);
    const hist=new Uint32Array(256);
    for(let i=0;i<gray.length;i++){
        const lum=(rgba[i*4]+2*rgba[i*4+1]+rgba[i*4+2])/4;
        gray[i]=lum;
        if(i%width>=80 && i%width<740) hist[gray[i]]++;
    }
    function level(q) {
        let sum=0;
        return hist.findIndex(x=>(sum+=x)>=660*height*q);
    }
    const dark=level(.012), light=level(.7);
    const cutoff=(dark+light)/2;
    const rows=[];
    if(light-dark>32) {
        for(let y=0;y<height;y++) {
            let count=0;
            for(let x=80;x<740;x++) if(gray[y*width+x]<cutoff) count++;
            if(count<9 || count>510) continue;
            const prev=rows.at(-1);
            if(prev && y-prev.end<=3) prev.end=y;
            else rows.push({start:y,end:y});
        }
    }
    const band=rows.filter(r=>r.end-r.start>=16 && r.start<130 && r.end>80)
        .sort((a,b)=>(b.end-b.start)-(a.end-a.start))[0];
    stripCtx.fillStyle='white';
    stripCtx.fillRect(0,0,820,150);
    let status='Suche Nummer …';
    if(band && band.start>2 && band.end<207) {
        const h=band.end-band.start+1;
        let left=width,right=0;
        for(let x=0;x<width;x++) {
            let count=0;
            for(let y=band.start;y<=band.end;y++) if(gray[y*width+x]<cutoff) count++;
            if(count>=Math.max(3,h*.10)) {
                left=Math.min(x,left);
                right=x;
            }
        }
        // Ganze Zeile samt seitlichem Kontrollbereich aus demselben Standbild.
        const span=right-left+1;
        const zoom=Math.min(3,98/h,590/Math.max(1,span));
        if(span>h*2 && left>4 && right<815 && zoom>=.55) {
            const pad=3;
            stripCtx.drawImage(area,0,band.start-pad,width,h+2*pad,
                410-(left+right+1)*zoom/2,75-(h+2*pad)*zoom/2,width*zoom,(h+2*pad)*zoom);
            status=h<26 ? 'Los etwas näher halten' : 'Nummer mittig ausrichten';
        } else {
            stripCtx.drawImage(area,0,-30);
            status='Nummer mittig ausrichten';
        }
    } else stripCtx.drawImage(area,0,-30);
    ctx.drawImage(strip,80,0,660,150,0,0,660,150);
    return status;
}

async function scan(current, worker) {
    if (session !== current) return;
    try {
        if (video.readyState >= 2 && video.currentTime !== current.time) {
            current.time = video.currentTime;
            // Die zentrierte Vorschau verwendet object-fit: cover.
            const scale = cropFactor * Math.max(video.clientWidth/video.videoWidth, video.clientHeight/video.videoHeight);
            const w = frame.clientWidth/scale, h = frame.clientHeight/scale;
            // Das Standbild und der erkannte Ausschnitt stammen aus demselben Frame.
            if (shot.width !== video.videoWidth || shot.height !== video.videoHeight) {
                shot.width = video.videoWidth;
                shot.height = video.videoHeight;
            }
            scene.drawImage(video,0,0);
            const wide=w*strip.width/canvas.width;
            const tall=h*area.height/canvas.height;
            areaCtx.fillStyle='white';
            areaCtx.fillRect(0,0,area.width,area.height);
            areaCtx.drawImage(shot,(video.videoWidth-wide)/2,(video.videoHeight-tall)/2,wide,tall,0,0,area.width,area.height);
            const guidance=prepareLine();
            current.timer = setTimeout(() => failOCR(current), 12000);
            const {data} = await worker.recognize(canvas, {}, {text:true,blocks:true});
            if (session !== current) return;
            clearTimeout(current.timer);
            const n = data.text.replace(/\s/g,'');
            if (valid.test(n) && completeLine(data,n)) {
                const {number,unsure}=readNumber(data,n);
                photo.width = shot.width;
                photo.height = shot.height;
                photo.getContext('2d').drawImage(shot,0,0);
                previous = number;
                stop();
                if (unsure) {
                    input.value = number;
                    hint.textContent = '3 oder 5? Nummer unten prüfen.';
                } else check(number,true);
                return;
            }
            hint.textContent = guidance;
        }
        current.timer = setTimeout(() => scan(current,worker), 320);
    } catch { failOCR(current); }
}

// Auf dem iPhone zuerst 0,5×, danach 1× wählen.
// Kombinierte Kameras können im Nahbereich selbst das Objektiv wechseln.
const iphone = /iPhone/i.test(navigator.userAgent);
const cropFactor = iphone ? 1.65 : 1;
video.style.transform = photo.style.transform = 'scale(' + cropFactor + ')';
let preferredCamera = '';

function lensOrder(devices) {
    const rear = devices.filter(d => d.kind === 'videoinput' && d.deviceId &&
        !/front|vorne|vorder|true.?depth|tele|dual|doppel|triple|dreifach|fusion/i.test(d.label));
    const ultra = rear.find(d => /ultra[\s-]*(wide|weit)|0[.,]5\s*[x×]?/i.test(d.label));
    const regular = rear.filter(d => d!==ultra && !/ultra|macro|makro|0[.,]5/i.test(d.label));
    const main = regular.find(d => /weitwinkel|wide[ -]?angle|hauptkamera|main camera|back wide|\b1[×x]/i.test(d.label))
        || regular.find(d => /^(back camera|rear camera|rückkamera|kamera hinten|rückseitige kamera|kamera auf der rückseite)$/i.test(d.label.trim()));
    return [ultra?.deviceId,main?.deviceId].filter(Boolean);
}

async function openCamera(current) {
    const media = navigator.mediaDevices;
    const open = id => media.getUserMedia({video:{
        ...(id ? {deviceId:{exact:id}} : {facingMode:{ideal:'environment'}}),
        width:{ideal:iphone ? 1920 : 1280}
    }});
    if (!iphone) return open('');
    const discover = async () => {
        try { return lensOrder(await media.enumerateDevices()); }
        catch { return []; }
    };
    let ids = await discover();
    if (session !== current) return;
    if (!ids.length && preferredCamera) ids = [preferredCamera];
    // Vor der ersten Freigabe fehlen in Safari oft die Kameranamen.
    if (!ids.length) {
        const stream = await open('');
        ids = await discover();
        if (!ids.length || session !== current) return stream;
        if (stream.getVideoTracks()[0].getSettings?.().deviceId === ids[0]) {
            preferredCamera = ids[0];
            return stream;
        }
        stream.getTracks().forEach(t => t.stop());
    }
    for (const id of ids) {
        if (session !== current) return;
        try {
            const stream = await open(id);
            if (session === current) preferredCamera = id;
            return stream;
        } catch (error) {
            if (session !== current || error.name === 'NotAllowedError') throw error;
            preferredCamera = '';
        }
    }
    if (session === current) return open('');
}

async function start() {
    clearResult();
    if (!navigator.mediaDevices?.getUserMedia) {
        stop('Kamera nicht verfügbar. Nummer eingeben.');
        return;
    }
    const current = session = {};
    camera.ariaLabel = camera.title = 'Kamera stoppen';
    hint.textContent = 'Kamera wird gestartet …';
    try {
        const stream = await openCamera(current);
        if (!stream) return;
        if (session !== current) return stream.getTracks().forEach(t => t.stop());
        stream.getVideoTracks()[0].onended = () => {
            if (session === current) stop('Kamera unterbrochen. Bitte neu starten.');
        };
        video.srcObject = stream;
        current.timer = setTimeout(() => failOCR(current),25000);
        await video.play();
        if (session !== current) return;
        photo.hidden = true;
        digits.textContent = '';
        input.value = '';
        frame.parentElement.classList.add('live');
        hint.textContent = 'Scanner lädt …';
        try {
            const worker = await (engine ||= loadEngine());
            if (session !== current) return;
            clearTimeout(current.timer);
            scan(current,worker);
        } catch { failOCR(current); }
    } catch (error) {
        if (session === current) stop(error.name === 'NotAllowedError' ?
            'Bitte Kamerazugriff erlauben.' :
            'Kamera nicht verfügbar. Nummer eingeben.');
    }
}

camera.onclick = () => session ? stop('Pausiert · Zum Fortsetzen tippen') : start();
function manualEntry() {
    previous = '';
    stop('Zum Scannen tippen');
    photo.width = 0;
    clearResult();
}
input.onfocus = () => {
    manualEntry();
    input.select();
};
input.oninput = manualEntry;
input.form.onsubmit = event => {
    event.preventDefault();
    manualEntry();
    const n = input.value.trim();
    if (valid.test(n)) check(n);
    else {
        input.focus();
        hint.textContent = 'Bitte 5 bis 7 Ziffern eingeben.';
    }
};
document.addEventListener('visibilitychange', () => {
    if (!document.hidden && pendingStart) { pendingStart = false; start(); }
    if (document.hidden && session) stop('Scan pausiert. Starte die Kamera erneut.');
});
window.addEventListener('pagehide', () => stop());

let pendingStart = document.hidden;
if (!pendingStart) start();
