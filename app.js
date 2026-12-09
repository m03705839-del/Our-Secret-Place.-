
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {getAuth,signInWithEmailAndPassword,onAuthStateChanged,signOut,updateProfile} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {getFirestore,collection,addDoc,deleteDoc,onSnapshot,query,orderBy,serverTimestamp,doc,setDoc,runTransaction,limit,getDoc} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {getStorage,ref,uploadBytes,getDownloadURL} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js';

const firebaseConfig={
 apiKey:'AIzaSyCOmXbV7tmeCpdBd4VS5efKq4E6xLtxs_E',
 authDomain:'jasser-and-jana.firebaseapp.com',
 projectId:'jasser-and-jana',
 storageBucket:'jasser-and-jana.firebasestorage.app',
 messagingSenderId:'273472823856',
 appId:'1:273472823856:web:bba0ff10ccb42712f443f5',
 measurementId:'G-N1QMSSN7E3'
};

const ALLOWED=[
 'Ln7Fqgb3Q9T7Bq9qKb5aUbk6xOv1',
 'DfALR3pxveVCZzRX3Bel9snkpkU2'
];

const firebase=initializeApp(firebaseConfig);
const auth=getAuth(firebase);
const db=getFirestore(firebase);
const storage=getStorage(firebase);

const ROOT=['privatePair','data'];

let user=null;
let unsubs=[];
let recorder=null;
let recordStream=null;
let recording=false;
let toastTimer;

const $=id=>document.getElementById(id);

const col=name=>collection(db,...ROOT,name);
const refDoc=(name,id)=>doc(db,...ROOT,name,id);

const escapeHTML=v=>String(v??'').replace(/[&<>"']/g,c=>({
 '&':'&amp;',
 '<':'&lt;',
 '>':'&gt;',
 '"':'&quot;',
 "'":'&#39;'
}[c]));

function toast(message){
 const t=$('toast');
 if(!t)return;

 t.textContent=message;
 t.classList.add('show');

 clearTimeout(toastTimer);

 toastTimer=setTimeout(()=>{
  t.classList.remove('show');
 },3000);
}

function showError(prefix,e){
 console.error(prefix,e);
 toast(`${prefix}: ${e?.message||e}`);
}

function subscribe(name,render,sort=true){
 const q=query(
  col(name),
  ...(sort?[orderBy('createdAt','asc')]:[]),
  limit(250)
 );

 const unsub=onSnapshot(
  q,
  s=>render(s.docs.map(d=>({id:d.id,...d.data()}))),
  e=>showError('تعذر تحميل البيانات',e)
 );

 unsubs.push(unsub);
}

async function addItem(name,data){
 if(!user)throw new Error('سجّل الدخول أولًا');

 return addDoc(col(name),{
  ...data,
  uid:user.uid,
  createdAt:serverTimestamp()
 });
}

async function uploadMedia(file,folder){
 if(!file)throw new Error('لم يتم اختيار ملف');

 if(file.size>30*1024*1024)
  throw new Error('حجم الملف أكبر من 30 ميجابايت');

 const safe=file.name.replace(/[^\w.-]/g,'_');
 const path=`${folder}/${user.uid}/${Date.now()}_${safe}`;
 const storageRef=ref(storage,path);
 const contentType=file.type||(file.name.toLowerCase().endsWith('.pdf')?'application/pdf':'application/octet-stream');

 await uploadBytes(storageRef,file,{contentType});

 return{
  url:await getDownloadURL(storageRef),
  type:contentType,
  name:file.name,
  path
 };
}


/* PDF files are stored in Firestore chunks so the app does not require Firebase Storage/Blaze.
   Each chunk is kept comfortably below Firestore's 1 MiB document limit. */
const PDF_CHUNK_BYTES=350*1024;
function bytesToBase64(bytes){let binary='';const step=0x8000;for(let i=0;i<bytes.length;i+=step)binary+=String.fromCharCode(...bytes.subarray(i,i+step));return btoa(binary);}
function base64ToBytes(value){const binary=atob(value);const bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return bytes;}
async function savePdfInFirestore(file){
 if(!user)throw new Error('سجّل الدخول أولًا');
 if(file.size>30*1024*1024)throw new Error('حجم ملف PDF أكبر من الحد الأقصى المسموح به وهو 30 ميجابايت.');
 const bytes=new Uint8Array(await file.arrayBuffer());
 const ids=[];const total=Math.ceil(bytes.length/PDF_CHUNK_BYTES);
 for(let i=0;i<total;i++){
  $('bookFormStatus').textContent=`جارٍ حفظ ملف PDF (${i+1}/${total})...`;
  const part=bytes.subarray(i*PDF_CHUNK_BYTES,Math.min((i+1)*PDF_CHUNK_BYTES,bytes.length));
  const chunkRef=doc(col('bookPdfChunks'));
  await setDoc(chunkRef,{uid:user.uid,base64:bytesToBase64(part),index:i,createdAt:serverTimestamp()});
  ids.push(chunkRef.id);
 }
 return {pdfChunkIds:ids,pdfSize:file.size,pdfName:file.name,pdfStoredInFirestore:true};
}
async function loadPdfFromFirestore(book){
 if(!Array.isArray(book.pdfChunkIds)||!book.pdfChunkIds.length)throw new Error('ملف PDF غير موجود في التخزين.');
 const snaps=await Promise.all(book.pdfChunkIds.map(id=>getDoc(refDoc('bookPdfChunks',id))));const parts=[];let total=0;
 for(const snap of snaps){if(!snap.exists())throw new Error('جزء من ملف PDF غير موجود.');const bytes=base64ToBytes(snap.data().base64||'');parts.push(bytes);total+=bytes.length;}
 const merged=new Uint8Array(total);let offset=0;for(const part of parts){merged.set(part,offset);offset+=part.length;}return merged;
}

/* ==============================
   LOGIN
============================== */

$('login').addEventListener('click',async()=>{
 const email=$('email').value.trim();
 const password=$('password').value;

 if(!email||!password){
  $('authMsg').textContent='اكتب البريد الإلكتروني وكلمة المرور.';
  return;
 }

 const b=$('login');
 b.disabled=true;
 b.textContent='جارٍ الدخول...';

 try{
  await signInWithEmailAndPassword(auth,email,password);
 }catch(e){
  $('authMsg').textContent='تعذر تسجيل الدخول: '+e.message;
 }finally{
  b.disabled=false;
  b.textContent='تسجيل الدخول';
 }
});

$('password').addEventListener('keydown',e=>{
 if(e.key==='Enter')$('login').click();
});


/* ==============================
   AUTH STATE
============================== */

onAuthStateChanged(auth,async u=>{
 unsubs.forEach(f=>f());
 unsubs=[];

 if(!u){
  user=null;

  $('auth').classList.remove('hidden');
  $('app').classList.add('hidden');
  $('nav').classList.add('hidden');

  return;
 }

 if(!ALLOWED.includes(u.uid)){
  await signOut(auth);
  $('authMsg').textContent='هذا الحساب غير مصرح له باستخدام التطبيق.';
  return;
 }

 user=u;

 $('auth').classList.add('hidden');
 $('app').classList.remove('hidden');
 $('nav').classList.remove('hidden');

 const savedName=localStorage.getItem('jj_display_name');

 $('hello').textContent=`أهلًا ${savedName||u.displayName||'بعودتك'}`;

 $('todayLine').textContent=new Intl.DateTimeFormat(
  'ar-EG',
  {weekday:'long',day:'numeric',month:'long'}
 ).format(new Date());

 subscribe('messages',renderMessages);
 subscribe('stories',renderStories);
 subscribe('memories',renderMemories);
 subscribe('moments',renderMoments);
 subscribe('quizzes',renderQuizzes);
 subscribe('books',renderBooks);
 listenGame();
 listenRps();
 listenNewGames();

 renderProfile();
});


/* ==============================
   CHAT
============================== */

function installDeleteMessageStyle(){
 if(document.getElementById('deleteMessageStyle'))return;

 const style=document.createElement('style');

 style.id='deleteMessageStyle';

 style.textContent=`
  .delete-message{
   display:block;
   margin-top:10px;
   padding:6px 11px;
   border:1px solid #a94d55;
   border-radius:9px;
   background:transparent;
   color:#e58b91;
   font-size:12px;
   cursor:pointer;
  }

  .delete-message:disabled{
   opacity:.5;
   cursor:wait;
  }
 `;

 document.head.appendChild(style);
}

function renderMessages(items){
 installDeleteMessageStyle();

 $('messages').innerHTML=items.map(x=>{
  const mine=x.uid===user?.uid;
  let media='';

  if(x.url){
   if((x.type||'').startsWith('image/')){
    media=`<img loading="lazy" src="${escapeHTML(x.url)}" alt="صورة مرفقة">`;
   }else if((x.type||'').startsWith('video/')){
    media=`<video controls preload="metadata" src="${escapeHTML(x.url)}"></video>`;
   }else if((x.type||'').startsWith('audio/')){
    media=`<audio controls preload="metadata" src="${escapeHTML(x.url)}"></audio>`;
   }
  }

  const time=x.createdAt?.toDate
   ?x.createdAt.toDate().toLocaleTimeString(
     'ar-EG',
     {hour:'2-digit',minute:'2-digit'}
    )
   :'الآن';

  return `
   <article class="bubble ${mine?'mine':''}">
    <div class="meta">${mine?'أنت':'جنى'} · ${time}</div>
    ${escapeHTML(x.text||'')}
    ${media}
    ${mine?`
     <button
      class="delete-message"
      data-delete-message="${escapeHTML(x.id)}"
      type="button"
     >🗑 حذف الرسالة</button>
    `:''}
   </article>
  `;
 }).join('');

 $('messages').scrollTop=$('messages').scrollHeight;
}


// حذف الرسالة من المحادثة عند الطرفين
$('messages').addEventListener('click',async e=>{
 const btn=e.target.closest('[data-delete-message]');
 if(!btn)return;

 const messageId=btn.dataset.deleteMessage;
 if(!messageId)return;

 if(!confirm('هل أنت متأكد أنك تريد حذف هذه الرسالة؟'))return;

 btn.disabled=true;

 try{
  await deleteDoc(refDoc('messages',messageId));
  toast('تم حذف الرسالة من المحادثة');
 }catch(err){
  showError('تعذر حذف الرسالة',err);
  btn.disabled=false;
 }
});


// إرسال رسالة نصية أو مرفق
$('sendMessage').onclick=async()=>{
 const text=$('messageText').value.trim();
 const file=$('chatFile').files[0];

 if(!text&&!file)return;

 const btn=$('sendMessage');
 btn.disabled=true;

 try{
  const media=file
   ?await uploadMedia(file,'chat')
   :{};

  await addItem('messages',{
   text,
   ...media
  });

  $('messageText').value='';
  $('chatFile').value='';

 }catch(e){
  showError('لم تُرسل الرسالة',e);
 }finally{
  btn.disabled=false;
 }
};

$('messageText').addEventListener('keydown',e=>{
 if(e.key==='Enter'&&!e.shiftKey){
  e.preventDefault();
  $('sendMessage').click();
 }
});


/* ==============================
   STORIES
============================== */

function renderStories(items){
 $('storyList').innerHTML=items.slice().reverse().map(x=>`
  <article class="entry">
   <div class="meta">${escapeHTML(x.author||'حكاية مشتركة')}</div>
   <b>${escapeHTML(x.title)}</b>
   <p>${escapeHTML(x.body)}</p>
  </article>
 `).join('')||'<p class="muted">لسه مفيش قصص. اكتبوا أول حكاية.</p>';
}

$('addStory').onclick=async()=>{
 const title=$('storyTitle').value.trim();
 const body=$('storyBody').value.trim();

 if(!title||!body)
  return toast('اكتب عنوان القصة ومحتواها');

 try{
  await addItem('stories',{
   title,
   body,
   author:user.email
  });

  $('storyTitle').value='';
  $('storyBody').value='';

  toast('تم نشر القصة');

 }catch(e){
  showError('تعذر نشر القصة',e);
 }
};


/* ==============================
   MEMORIES
============================== */

function renderMemories(items){
 $('memoryList').innerHTML=items.slice().reverse().map(x=>`
  <article class="entry">
   <b>${escapeHTML(x.title)}</b>
   <p>${escapeHTML(x.body)}</p>
   <div class="meta">
    ${x.createdAt?.toDate?.().toLocaleDateString('ar-EG')||''}
   </div>
  </article>
 `).join('')||'<p class="muted">أضيفوا أول ذكرى ليبدأ الألبوم.</p>';
}

$('addMemory').onclick=async()=>{
 const title=$('memoryTitle').value.trim();
 const body=$('memoryText').value.trim();

 if(!title||!body)
  return toast('اكتب عنوان الذكرى وتفاصيلها');

 try{
  await addItem('memories',{title,body});

  $('memoryTitle').value='';
  $('memoryText').value='';

  toast('تمت إضافة الذكرى');

 }catch(e){
  showError('تعذرت إضافة الذكرى',e);
 }
};


/* ==============================
   DAILY MOMENTS
============================== */

function renderMoments(items){
 $('momentList').innerHTML=items.slice().reverse().map(x=>`
  <article class="entry">
   <div class="meta">
    لقطة يومية · ${escapeHTML(x.author||'')}
   </div>

   ${x.type?.startsWith('image/')
    ?`<img loading="lazy" src="${escapeHTML(x.url)}" alt="لقطة يومية">`
    :`<video controls preload="metadata" src="${escapeHTML(x.url)}"></video>`
   }

   <p>${escapeHTML(x.caption||'')}</p>
  </article>
 `).join('')||'<p class="muted">اللقطات اليومية هتظهر هنا.</p>';
}

$('addMoment').onclick=async()=>{
 const file=$('momentFile').files[0];

 if(!file)
  return toast('اختار صورة أو فيديو الأول');

 const b=$('addMoment');
 b.disabled=true;

 try{
  const media=await uploadMedia(file,'moments');

  await addItem('moments',{
   ...media,
   caption:$('momentCaption').value.trim(),
   author:user.email
  });

  $('momentFile').value='';
  $('momentCaption').value='';

  toast('تمت مشاركة اللقطة');

 }catch(e){
  showError('تعذر رفع اللقطة',e);
 }finally{
  b.disabled=false;
 }
};


/* ==============================
   TIC TAC TOE
   جاسر = X
   جنى = O
============================== */

let gameData={
 board:Array(9).fill(''),
 turn:'X',
 turnUid:ALLOWED[0],
 status:'ابدأوا جولة جديدة'
};

function winner(board){
 const lines=[
  [0,1,2],
  [3,4,5],
  [6,7,8],
  [0,3,6],
  [1,4,7],
  [2,5,8],
  [0,4,8],
  [2,4,6]
 ];

 for(const line of lines){
  if(line.every(i=>board[i]&&board[i]===board[line[0]]))
   return board[line[0]];
 }

 return board.every(Boolean)?'draw':null;
}

function drawBoard(){
 const board=$('board');
 if(!board)return;

 const cells=Array.isArray(gameData.board)
  ?gameData.board
  :Array(9).fill('');

 board.innerHTML=cells.map((v,i)=>`
  <button
   class="cell"
   data-cell="${i}"
   ${v||winner(cells)?'disabled':''}
  >${escapeHTML(v)}</button>
 `).join('');

 board.querySelectorAll('[data-cell]').forEach(b=>{
  b.onclick=()=>moveCell(Number(b.dataset.cell));
 });
}

function listenGame(){
 unsubs.push(onSnapshot(
  refDoc('games','current'),
  s=>{
   if(s.exists()){
    gameData=s.data();

    if(!Array.isArray(gameData.board))
     gameData.board=Array(9).fill('');

   }else{
    gameData={
     board:Array(9).fill(''),
     turn:'X',
     turnUid:ALLOWED[0],
     status:'ابدأوا جولة جديدة'
    };
   }

   const currentMark=gameData.turn||'X';
   const currentName=currentMark==='X'?'جاسر':'جنى';

   $('gameStatus').textContent=
    gameData.status||`الدور على ${currentName}`;

   drawBoard();
  },
  e=>showError('مشكلة في لعبة إكس أو',e)
 ));
}

async function moveCell(i){
 try{
  if(!Number.isInteger(i)||i<0||i>8)return;

  await runTransaction(db,async tx=>{
   const r=refDoc('games','current');
   const s=await tx.get(r);

   const d=s.exists()?s.data():{
    board:Array(9).fill(''),
    turn:'X',
    turnUid:ALLOWED[0]
   };

   const b=Array.isArray(d.board)
    ?[...d.board]
    :Array(9).fill('');

   const mark=d.turn||'X';

   const expectedUid=d.turnUid||
    (mark==='X'?ALLOWED[0]:ALLOWED[1]);

   if(user.uid!==expectedUid)
    throw new Error('مش دورك حاليًا.');

   if(b[i]||winner(b))return;

   b[i]=mark;

   const result=winner(b);
   const nextMark=mark==='X'?'O':'X';
   const nextUid=nextMark==='X'?ALLOWED[0]:ALLOWED[1];

   let status;

   if(result==='draw'){
    status='تعادل! ابدأوا جولة جديدة.';
   }else if(result){
    status=`🏆 الفائز: ${result==='X'?'جاسر':'جنى'}`;
   }else{
    status=`الدور على ${nextMark==='X'?'جاسر':'جنى'}`;
   }

   tx.set(r,{
    board:b,
    turn:nextMark,
    turnUid:nextUid,
    status,
    lastUid:user.uid,
    updatedAt:serverTimestamp(),
    uid:s.exists()?(d.uid||user.uid):user.uid
   },{merge:true});
  });

 }catch(e){
  showError('تعذر تنفيذ الحركة',e);
 }
}

$('newGame').onclick=async()=>{
 try{
  await setDoc(refDoc('games','current'),{
   board:Array(9).fill(''),
   turn:'X',
   turnUid:ALLOWED[0],
   status:'بدأت جولة جديدة — جاسر يبدأ',
   uid:user.uid,
   updatedAt:serverTimestamp()
  });

  toast('بدأت جولة جديدة');

 }catch(e){
  showError('تعذر بدء الجولة',e);
 }
};


/* ==============================
   ROCK PAPER SCISSORS
============================== */

let rpsData={};

function rpsResult(a,b){
 if(a===b)return 'draw';

 if(
  (a==='حجر'&&b==='مقص')||
  (a==='ورقة'&&b==='حجر')||
  (a==='مقص'&&b==='ورقة')
 ){
  return 'first';
 }

 return 'second';
}

function listenRps(){
 unsubs.push(onSnapshot(
  refDoc('games','rps'),
  s=>{
   rpsData=s.exists()?s.data():{};

   const picks=rpsData.picks||{};
   const myPick=picks[user.uid];

   document.querySelectorAll('[data-choice]').forEach(b=>{
    b.disabled=!!myPick;
   });

   const first=picks[ALLOWED[0]];
   const second=picks[ALLOWED[1]];

   if(first&&second){
    const result=rpsResult(first,second);

    if(result==='draw'){
     $('rpsStatus').textContent=
      `تعادل! جاسر: ${first} — جنى: ${second}`;
    }else{
     const winnerName=result==='first'?'جاسر':'جنى';

     $('rpsStatus').textContent=
      `🏆 ${winnerName} فاز! جاسر: ${first} — جنى: ${second}`;
    }

   }else if(myPick){
    $('rpsStatus').textContent=
     'تم تسجيل اختيارك. في انتظار اختيار الطرف الآخر.';

   }else{
    $('rpsStatus').textContent=
     'اختاروا حجر أو ورقة أو مقص لبدء الجولة.';
   }
  },
  e=>showError('مشكلة في حجر ورقة مقص',e)
 ));
}


// تسجيل اختيار كل لاعب مرة واحدة في الجولة
document.querySelectorAll('[data-choice]').forEach(b=>{
 b.onclick=async()=>{
  if(b.disabled)return;

  try{
   await runTransaction(db,async tx=>{
    const r=refDoc('games','rps');
    const s=await tx.get(r);

    const d=s.exists()?s.data():{
     picks:{},
     round:1
    };

    const picks={...(d.picks||{})};

    if(picks[user.uid]){
     throw new Error('اختيارك اتسجل بالفعل. انتظر الجولة الجديدة.');
    }

    picks[user.uid]=b.dataset.choice;

    tx.set(r,{
     picks,
     round:d.round||1,
     uid:s.exists()?(d.uid||user.uid):user.uid,
     updatedAt:serverTimestamp()
    },{merge:true});
   });

   toast('تم تسجيل اختيارك');

  }catch(e){
   showError('تعذر تسجيل الاختيار',e);
  }
 };
});


// إعادة الجولة بعد اختيار الطرفين
$('resetRps').onclick=async()=>{
 try{
  await runTransaction(db,async tx=>{
   const r=refDoc('games','rps');
   const s=await tx.get(r);

   const d=s.exists()?s.data():{picks:{},round:0};
   const picks=d.picks||{};

   if(!picks[ALLOWED[0]]||!picks[ALLOWED[1]]){
    throw new Error('لازم اللاعبان يسجلان اختيارهما أولًا.');
   }

   tx.set(r,{
    picks:{},
    round:(d.round||0)+1,
    uid:user.uid,
    updatedAt:serverTimestamp()
   },{merge:true});
  });

  toast('بدأت جولة جديدة');

 }catch(e){
  showError('تعذر بدء الجولة',e);
 }
};



/* ==============================
   FOUR NEW GAMES
============================== */
const gameModes={memory:'online',choice:'online',guess:'online',wheel:'online'};
const newGameData={memory:null,choice:null,guess:null,wheel:null};
const soloGameData={memory:null,choice:null,guess:null,wheel:null};
const choicePrompts=[
 ['تسافر للماضي ولا المستقبل؟','الماضي','المستقبل'],
 ['تعيش جنب البحر ولا وسط الجبال؟','جنب البحر','وسط الجبال'],
 ['تقدر تطير ولا تختفي؟','تطير','تختفي'],
 ['تفضل فيلم غموض ولا مغامرة؟','غموض','مغامرة'],
 ['رحلة طويلة ولا يوم هادي في البيت؟','رحلة طويلة','يوم هادي'],
 ['تعيش من غير ألعاب ولا من غير أفلام؟','من غير ألعاب','من غير أفلام'],
 ['التحكم في الوقت ولا الانتقال الآني؟','التحكم في الوقت','الانتقال الآني'],
 ['تقرأ أفكار الناس ولا تتكلم كل اللغات؟','قراءة الأفكار','كل اللغات'],
 ['بيت على البحر ولا بيت وسط غابة؟','على البحر','وسط غابة'],
 ['تفضل الشتاء ولا الصيف؟','الشتاء','الصيف'],
 ['تعيش في عالم أنمي ولا عالم ألعاب؟','عالم أنمي','عالم ألعاب'],
 ['تكون سريع جدًا ولا قوي جدًا؟','سريع جدًا','قوي جدًا'],
 ['تسمع أغاني طول اليوم ولا تشوف مسلسلات؟','أغاني','مسلسلات'],
 ['تسافر مع أصحابك ولا مع عيلتك؟','أصحابي','عيلتي'],
 ['تفضل القطط ولا الكلاب؟','القطط','الكلاب'],
 ['تعيش في مدينة كبيرة ولا قرية هادية؟','مدينة كبيرة','قرية هادية'],
 ['تتعلم الرسم ولا العزف؟','الرسم','العزف'],
 ['تختار ذاكرة قوية جدًا ولا تركيز خارق؟','ذاكرة قوية','تركيز خارق'],
 ['تفضل الشروق ولا الغروب؟','الشروق','الغروب'],
 ['تأكل أكلك المفضل كل يوم ولا تجرب أكلة جديدة كل يوم؟','أكلي المفضل','أكلة جديدة'],
 ['تكون بطل قصة غموض ولا قصة خيال؟','غموض','خيال'],
 ['تعيش من غير إنترنت ولا من غير تلفزيون؟','من غير إنترنت','من غير تلفزيون'],
 ['تفضل الرسائل المكتوبة ولا المكالمات؟','رسائل','مكالمات'],
 ['تزور الفضاء ولا أعماق المحيط؟','الفضاء','أعماق المحيط'],
 ['تقدر توقف المطر ولا تتحكم في الرياح؟','توقف المطر','تتحكم في الرياح'],
 ['تفضل يوم مليان مغامرات ولا يوم راحة؟','مغامرات','راحة'],
 ['تكون مشهور بموهبتك ولا ناجح في هدوء؟','مشهور','ناجح في هدوء'],
 ['تختار قوة الشفاء ولا قوة الحماية؟','الشفاء','الحماية'],
 ['تعيش في الماضي مع ذكرياته ولا تبدأ مستقبل جديد؟','الماضي','المستقبل'],
 ['تفضل كتاب ورقي ولا كتاب إلكتروني؟','ورقي','إلكتروني'],
 ['تتعلم لغة جديدة ولا مهارة تقنية؟','لغة جديدة','مهارة تقنية'],
 ['تكون قائد فريق ولا عضو أساسي؟','قائد','عضو أساسي'],
 ['تختار يوم إضافي في الأسبوع ولا ساعة إضافية كل يوم؟','يوم إضافي','ساعة إضافية'],
 ['تفضل المطر مع موسيقى ولا شمس مع نسمة هوا؟','مطر وموسيقى','شمس ونسمة'],
 ['تقدر تفهم الحيوانات ولا تتحدث مع النباتات؟','تفهم الحيوانات','تتحدث مع النباتات'],
 ['تعيش مغامرة في الفضاء ولا في جزيرة؟','الفضاء','جزيرة'],
 ['تختار قوة خارقة واحدة ولا ثلاث مهارات عادية؟','قوة خارقة','ثلاث مهارات'],
 ['تفضل الألغاز ولا المسابقات السريعة؟','الألغاز','المسابقات'],
 ['تكون عندك مكتبة ضخمة ولا غرفة ألعاب؟','مكتبة','غرفة ألعاب'],
 ['تفضل تخطط لكل حاجة ولا تسيبها للمفاجآت؟','التخطيط','المفاجآت']
];
const wordChallenges=[
 {word:'قمر',hint:'جسم نراه في السماء ليلًا.'},{word:'مفتاح',hint:'شيء نستخدمه لفتح الأبواب.'},
 {word:'كتاب',hint:'له صفحات ونقرأ ما بداخله.'},{word:'بحر',hint:'مسطح مائي واسع ومالح.'},
 {word:'ساعة',hint:'تخبرنا بالوقت.'},{word:'نجمة',hint:'تلمع في السماء.'},
 {word:'مرآة',hint:'نرى انعكاسنا فيها.'},{word:'مظلة',hint:'تحمينا من المطر.'},
 {word:'نافذة',hint:'نطل منها على الخارج.'},{word:'وسادة',hint:'نضع عليها رأسنا عند النوم.'},
 {word:'مصباح',hint:'ينير المكان في الظلام.'},{word:'حقيبة',hint:'نضع فيها أغراضنا ونحملها.'},
 {word:'حديقة',hint:'مكان فيه أشجار وزهور.'},{word:'قطار',hint:'وسيلة نقل تسير على قضبان.'},
 {word:'طائرة',hint:'وسيلة نقل تطير في السماء.'},{word:'مكتبة',hint:'مكان مليء بالكتب.'},
 {word:'ثلج',hint:'ماء متجمد وبارد.'},{word:'شمس',hint:'مصدر الضوء والدفء في النهار.'},
 {word:'راديو',hint:'نسمع منه محطات وأغاني.'},{word:'قلم',hint:'نكتب ونرسم به.'},
 {word:'خريطة',hint:'توضح الأماكن والطرق.'},{word:'جسر',hint:'يساعدنا على عبور نهر أو طريق.'},
 {word:'ساعة',hint:'قد نرتديها في المعصم.'},{word:'سحابة',hint:'تظهر في السماء وقد تحمل المطر.'},
 {word:'فراشة',hint:'حشرة لها أجنحة ملونة.'},{word:'سلحفاة',hint:'حيوان يحمل بيتًا صلبًا على ظهره.'},
 {word:'بطارية',hint:'تمد بعض الأجهزة بالطاقة.'},{word:'مرساة',hint:'تثبت السفينة في مكانها.'},
 {word:'مروحة',hint:'تحرك الهواء لتلطيف الجو.'},{word:'ثلّاجة',hint:'تحافظ على الطعام باردًا.'},
 {word:'مطر',hint:'ماء ينزل من السحاب.'},{word:'رمل',hint:'حبيبات ناعمة توجد على الشاطئ.'},
 {word:'شلال',hint:'ماء يسقط من مكان مرتفع.'},{word:'منظار',hint:'يساعدنا على رؤية الأشياء البعيدة.'},
 {word:'مغناطيس',hint:'يجذب بعض المعادن.'},{word:'بالون',hint:'ينتفخ بالهواء أو الغاز.'},
 {word:'مسرح',hint:'مكان تُعرض عليه التمثيليات.'},{word:'مفتاح',hint:'قد يكون إلكترونيًا لتشغيل جهاز.'},
 {word:'قوس قزح',hint:'ألوان تظهر في السماء بعد المطر.'},{word:'ساعة رملية',hint:'تقيس الوقت بحبات الرمل.'}
];
const wheelChallenges=[
 'احكِ موقفًا مضحكًا حصل لك.','اذكر 3 أشياء بتحبها.','قل اسم فيلم أو أنمي تنصح به.',
 'احكِ عن مكان تتمنى تزوره.','ارسم شيئًا في 20 ثانية وخلي الطرف الثاني يخمنه.',
 'اذكر ذكرى جميلة.','قل معلومة غريبة تعرفها.','اختار أغنية تصف مزاجك.',
 'احكِ عن أكتر هواية نفسك تتعلمها.','اذكر 3 حاجات بتخليك مبسوط.',
 'لو عندك يوم فاضي تمامًا، هتعمل إيه؟','صف شخصية أنمي من غير ما تقول اسمها.',
 'قول لغزًا وخلي الطرف الثاني يحله.','اذكر أكتر أكلة بتحبها وليه.',
 'احكِ عن موقف اتعلمت منه حاجة مهمة.','اختر عنوانًا لفيلم عن يومك.',
 'اذكر 3 أماكن نفسك تزورها.','قل حاجة صغيرة ممتن لها النهارده.',
 'اختار قوة خارقة وفسر اختيارك.','احكِ عن لعبة بتحبها.',
 'قول كلمة صعبة وخلي الطرف الثاني يكررها بسرعة.','اذكر 3 أشياء لونها أزرق.',
 'اختر حيوانًا تتمنى تفهم لغته.','احكِ عن كتاب أو قصة عجبتك.',
 'صف يومك بثلاث كلمات.','قل معلومة عن الفضاء.',
 'اذكر 3 أشياء ممكن تعملها في يوم ممطر.','اختر شخصية خيالية تتمنى تقابلها.',
 'احكِ عن أجمل مفاجأة حصلت لك.','قول اسم 5 أشياء تبدأ بحرف الميم.',
 'اختر مكانًا هادئًا تحب تقعد فيه.','اعمل صوت حيوان وخلي الطرف الثاني يخمن.',
 'اذكر مهارة أنت فخور إنك اتعلمتها.','احكِ عن حلم أو هدف نفسك تحققه.',
 'اختار لونًا يصف مزاجك واشرح السبب.','قول جملة من تأليفك فيها كلمة قمر.',
 'اذكر 3 حاجات بتخلي الصداقة جميلة.','اختار موسمًا من السنة وقل السبب.',
 'احكِ عن مغامرة تتمنى تجربها بشكل آمن.','اذكر لعبة قديمة بتحبها.'
];
const recentGamePicks={choice:[],guess:[],wheel:[]};
function pickFreshGame(key,pool){
 const keyOf=x=>Array.isArray(x)?x.join('|'):(x.word||x);
 let recent=recentGamePicks[key]||[];
 let candidates=pool.filter(x=>!recent.includes(keyOf(x)));
 if(!candidates.length){recent=[];candidates=pool.slice();}
 const picked=candidates[Math.floor(Math.random()*candidates.length)];
 recent=[...recent,keyOf(picked)].slice(-Math.min(10,pool.length-1));
 recentGamePicks[key]=recent;
 return picked;
}
const memorySymbols=['🌙','⭐','🎧','📚','🌸','🪐'];
function shuffledMemory(){const a=[...memorySymbols,...memorySymbols].map((v,i)=>({id:i,value:v,open:false,matched:false}));for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
function listenNewGames(){
 ['memory','choice','guess','wheel'].forEach(name=>unsubs.push(onSnapshot(refDoc('games',`new-${name}`),s=>{newGameData[name]=s.exists()?s.data():null;renderNewGame(name);},e=>showError('تعذر تحميل اللعبة',e))));
}
function setGameMode(name,mode){gameModes[name]=mode;document.querySelectorAll(`[data-mode-game="${name}"]`).forEach(b=>b.classList.toggle('selected',b.dataset.mode===mode));renderNewGame(name);}
document.querySelectorAll('[data-mode-game]').forEach(b=>b.addEventListener('click',()=>setGameMode(b.dataset.modeGame,b.dataset.mode)));
function gameDoc(name){return refDoc('games',`new-${name}`);}
function renderNewGame(name){
 const data=gameModes[name]==='solo'?soloGameData[name]:newGameData[name];
 if(name==='memory'){
  const board=$('memoryBoard');if(!board)return;
  const cards=data?.cards||[];
  board.innerHTML=cards.map((c,i)=>`<button class="memoryCard ${c.matched?'matched':''}" data-memory-card="${i}" ${c.matched||c.open||(!data||data.over)?'disabled':''}>${c.open||c.matched?escapeHTML(c.value):'✦'}</button>`).join('');
  board.querySelectorAll('[data-memory-card]').forEach(b=>b.onclick=()=>flipMemory(Number(b.dataset.memoryCard)));
  const turnName=data?.turnUid===ALLOWED[0]?'جاسر':'جنى';
  $('memoryStatus').textContent=!data?'ابدأوا لعبة جديدة.':data.over?'🎉 خلصت اللعبة! كل الأزواج اتجمعت.':gameModes.memory==='solo'?`الأزواج المكتشفة: ${data.pairs||0} من 6 · المحاولات: ${data.moves||0}`:`الدور على ${turnName} · الأزواج: ${data.pairs||0}/6 · المحاولات: ${data.moves||0}`;
 }
 if(name==='choice'){
  const prompt=data?.prompt;
  $('choiceQuestion').textContent=prompt?.q||'اضغط «سؤال جديد» للبدء.';
  $('choiceA').textContent=prompt?.a||'الاختيار الأول';$('choiceB').textContent=prompt?.b||'الاختيار الثاني';
  $('choiceA').disabled=!prompt||!!data?.answers?.[user?.uid];$('choiceB').disabled=!prompt||!!data?.answers?.[user?.uid];
  const answers=data?.answers||{};const count=Object.keys(answers).length;
  $('choiceStatus').textContent=!prompt?'اختار سؤالًا للبدء.':gameModes.choice==='solo'?(answers[user.uid]?'تم تسجيل اختيارك.':'اختار إجابتك.'):(count===2?`جاسر: ${answers[ALLOWED[0]]==='A'?prompt.a:prompt.b} · جنى: ${answers[ALLOWED[1]]==='A'?prompt.a:prompt.b}`:answers[user.uid]?'اختيارك اتسجل. مستنيين الطرف التاني.':'اختار إجابتك.');
 }
 if(name==='guess'){
  $('guessHint').textContent=data?.hint?`التلميح: ${data.hint}`:'اضغط «تحدي جديد» لعرض التلميح.';
  $('guessInput').disabled=!data||!!data.solved;$('guessSend').disabled=!data||!!data.solved;
  $('guessStatus').textContent=!data?'مستعد؟':data.solved?`🎉 الإجابة: ${data.word} — الفائز: ${data.winnerName||'تم الحل'}`:`التخمينات: ${(data.guesses||[]).length} · اكتب إجابتك.`;
  $('guessHistory').innerHTML=(data?.guesses||[]).slice(-8).reverse().map(g=>`<span>${escapeHTML(g)}</span>`).join('');
 }
 if(name==='wheel'){
  const results=data?.results||{};const mine=results[user?.uid];
  $('wheelFace').textContent=mine?'✦':'☾';
  $('wheelStatus').textContent=gameModes.wheel==='solo'?(mine||'لف العجلة وشوف تحديك.'):Object.keys(results).length?`نتيجتك: ${mine||'لسه ما لفيتش'} · الطرف الآخر: ${results[ALLOWED.find(x=>x!==user.uid)]||'لم يلف بعد'}`:'لف العجلة وشوف تحديك.';
 }
}
async function startMemory(){
 const state={cards:shuffledMemory(),selected:[],turnUid:ALLOWED[0],pairs:0,moves:0,over:false,uid:user.uid};
 if(gameModes.memory==='solo'){soloGameData.memory=state;renderNewGame('memory');return;}
 try{await setDoc(gameDoc('memory'),state);toast('بدأت لعبة الذاكرة — جاسر يبدأ');}catch(e){showError('تعذر بدء لعبة الذاكرة',e);}
}
$('memoryStart').onclick=startMemory;
async function flipMemory(i){
 try{
  if(gameModes.memory==='solo'){
   const d=soloGameData.memory;if(!d||d.selected.length>=2)return;
   const cards=d.cards.map(c=>({...c}));if(cards[i].open||cards[i].matched)return;
   cards[i].open=true;d.selected.push(i);
   if(d.selected.length===2){const [a,b]=d.selected;d.moves++;if(cards[a].value===cards[b].value){cards[a].matched=cards[b].matched=true;d.pairs++;d.selected=[];if(d.pairs===6)d.over=true;} }
   d.cards=cards;soloGameData.memory=d;renderNewGame('memory');return;
  }
  await runTransaction(db,async tx=>{const r=gameDoc('memory'),s=await tx.get(r);if(!s.exists())throw new Error('ابدأ لعبة جديدة أولًا.');const d=s.data();if(d.turnUid!==user.uid)throw new Error('استنى دورك.');if(d.over||d.selected?.length>=2)return;const cards=d.cards.map(c=>({...c}));if(cards[i].open||cards[i].matched)return;cards[i].open=true;const selected=[...(d.selected||[]),i];let pairs=d.pairs||0,moves=d.moves||0,turnUid=d.turnUid,over=false;if(selected.length===2){moves++;if(cards[selected[0]].value===cards[selected[1]].value){cards[selected[0]].matched=cards[selected[1]].matched=true;pairs++;selected.length=0;if(pairs===6)over=true;} }tx.set(r,{...d,cards,selected,pairs,moves,turnUid,over,uid:d.uid||user.uid,updatedAt:serverTimestamp()});});
 }catch(e){toast(e.message||'تعذر كشف الكرت');}
}
$('memoryHide').onclick=async()=>{
 if(gameModes.memory==='solo'){const d=soloGameData.memory;if(!d||d.selected.length!==2)return;d.cards=d.cards.map(c=>c.matched?c:{...c,open:false});d.selected=[];renderNewGame('memory');return;}
 try{await runTransaction(db,async tx=>{const r=gameDoc('memory'),s=await tx.get(r);if(!s.exists())return;const d=s.data();if(d.turnUid!==user.uid)throw new Error('مش دورك.');if((d.selected||[]).length!==2)throw new Error('اكشف كرتين الأول.');const cards=d.cards.map(c=>c.matched?c:{...c,open:false});tx.set(r,{...d,cards,selected:[],turnUid:ALLOWED.find(x=>x!==user.uid),updatedAt:serverTimestamp()});});}catch(e){toast(e.message);}
};
async function nextChoice(){const prompt=pickFreshGame('choice',choicePrompts);const state={prompt:{q:prompt[0],a:prompt[1],b:prompt[2]},answers:{},uid:user.uid};if(gameModes.choice==='solo'){soloGameData.choice=state;renderNewGame('choice');return;}try{await setDoc(gameDoc('choice'),state);toast('سؤال جديد!');}catch(e){showError('تعذر تحميل السؤال',e);}}
$('choiceNext').onclick=nextChoice;
document.querySelectorAll('[data-choice-game]').forEach(b=>b.onclick=async()=>{const pick=b.dataset.choiceGame;try{if(gameModes.choice==='solo'){const d=soloGameData.choice;if(!d)return;d.answers={[user.uid]:pick};renderNewGame('choice');return;}await runTransaction(db,async tx=>{const r=gameDoc('choice'),s=await tx.get(r);if(!s.exists())throw new Error('ابدأ بسؤال جديد.');const d=s.data(),answers={...(d.answers||{})};if(answers[user.uid])throw new Error('سجلت اختيارك بالفعل.');answers[user.uid]=pick;tx.set(r,{...d,answers,updatedAt:serverTimestamp()});});}catch(e){toast(e.message);}});
async function nextGuess(){const challenge=pickFreshGame('guess',wordChallenges);const state={word:challenge.word,hint:challenge.hint,guesses:[],solved:false,uid:user.uid};if(gameModes.guess==='solo'){soloGameData.guess=state;renderNewGame('guess');return;}try{await setDoc(gameDoc('guess'),state);toast('بدأ تحدي جديد!');}catch(e){showError('تعذر بدء التحدي',e);}}
$('guessNext').onclick=nextGuess;
$('guessSend').onclick=async()=>{const guess=$('guessInput').value.trim();if(!guess)return toast('اكتب تخمينك الأول.');try{if(gameModes.guess==='solo'){const d=soloGameData.guess;if(!d)return;if(guess.replace(/[أإآ]/g,'ا')===d.word.replace(/[أإآ]/g,'ا')){d.solved=true;d.winnerName='أنت';}else{d.guesses.push(guess);}soloGameData.guess=d;renderNewGame('guess');$('guessInput').value='';return;}await runTransaction(db,async tx=>{const r=gameDoc('guess'),s=await tx.get(r);if(!s.exists())throw new Error('ابدأ تحديًا جديدًا.');const d=s.data();if(d.solved)throw new Error('تم حل التحدي بالفعل.');const norm=x=>String(x).replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/\s/g,'');const right=norm(guess)===norm(d.word);tx.set(r,{...d,guesses:[...(d.guesses||[]),guess],solved:right,winnerName:right?(user.uid===ALLOWED[0]?'جاسر':'جنى'):'',updatedAt:serverTimestamp()});});$('guessInput').value='';}catch(e){toast(e.message||'تعذر تسجيل التخمين');}};
$('wheelSpin').onclick=async()=>{const result=pickFreshGame('wheel',wheelChallenges);if(gameModes.wheel==='solo'){soloGameData.wheel={results:{[user.uid]:result}};renderNewGame('wheel');return;}try{await runTransaction(db,async tx=>{const r=gameDoc('wheel'),s=await tx.get(r),d=s.exists()?s.data():{results:{}};const results={...(d.results||{}),[user.uid]:result};tx.set(r,{results,uid:d.uid||user.uid,updatedAt:serverTimestamp()});});}catch(e){showError('تعذر لف العجلة',e);}};

/* ==============================
   DIGITAL BOOKSHELF + READER
============================== */
let booksCache=[];let editingBookId=null;let activeBook=null;let readerPageIndex=0;let readerFontSize=18;let readerLight=false;let pdfDocument=null;let pdfRenderTask=null;let pdfJsPromise=null;let activePdfObjectUrl=null;
async function getPdfJs(){if(!pdfJsPromise){pdfJsPromise=import('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs').then(pdfjs=>{pdfjs.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs';return pdfjs;}).catch(err=>{pdfJsPromise=null;throw new Error('تعذر تحميل قارئ PDF الداخلي. تأكد من اتصال الإنترنت ثم أعد المحاولة. '+(err.message||''));});}return pdfJsPromise;}
function saveBookProgress(mode='text'){if(!activeBook)return;setDoc(refDoc('bookProgress',`${user.uid}_${activeBook.id}`),{uid:user.uid,bookId:activeBook.id,page:readerPageIndex,mode,updatedAt:serverTimestamp()},{merge:true}).catch(e=>console.warn('save book progress',e));}
function renderBooks(items){booksCache=items;const list=$('bookList');if(!list)return;list.innerHTML=items.slice().sort((a,b)=>(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0)).map(book=>`<article class="bookCard"><div class="bookCover">${(book.coverDataUrl||book.coverUrl)?`<img src="${escapeHTML(book.coverDataUrl||book.coverUrl)}" alt="غلاف ${escapeHTML(book.title)}">`:'📖'}</div><div class="bookInfo"><h3>${escapeHTML(book.title)}</h3><p class="muted compact">${escapeHTML(book.author||'مؤلف غير محدد')}</p><p>${escapeHTML(book.description||'لا يوجد وصف.')}</p><small class="muted">${Number(book.pageCount||0)} صفحة</small><div class="bookActions"><button class="primary" data-read-book="${escapeHTML(book.id)}">قراءة</button>${book.pdfUrl?`<a class="softButton" href="${escapeHTML(book.pdfUrl)}" target="_blank" rel="noopener">PDF</a>`:''}<button class="softButton" data-edit-book="${escapeHTML(book.id)}">تعديل</button><button class="softButton dangerBook" data-delete-book="${escapeHTML(book.id)}">حذف</button></div></div></article>`).join('')||'<p class="muted">المكتبة لسه فاضية. أضفوا أول كتاب من النموذج بالأعلى.</p>';list.querySelectorAll('[data-read-book]').forEach(b=>b.onclick=()=>openBook(b.dataset.readBook));list.querySelectorAll('[data-edit-book]').forEach(b=>b.onclick=()=>editBook(b.dataset.editBook));list.querySelectorAll('[data-delete-book]').forEach(b=>b.onclick=()=>deleteBook(b.dataset.deleteBook));}
function pagesFromText(text){return String(text||'').split(/\n\s*=== صفحة جديدة ===\s*\n/g).map(x=>x.trim()).filter(Boolean);}
async function compressBookCover(file){
 if(!file)return '';
 if(!file.type.startsWith('image/'))throw new Error('اختار صورة غلاف صحيحة.');
 const image=await new Promise((resolve,reject)=>{const img=new Image();const url=URL.createObjectURL(file);img.onload=()=>{URL.revokeObjectURL(url);resolve(img);};img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('تعذر قراءة صورة الغلاف.'));};img.src=url;});
 const max=420,scale=Math.min(1,max/Math.max(image.width,image.height));
 const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
 canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
 let quality=.72,data=canvas.toDataURL('image/jpeg',quality);
 while(data.length>650000&&quality>.4){quality-=.08;data=canvas.toDataURL('image/jpeg',quality);}
 if(data.length>750000)throw new Error('صورة الغلاف كبيرة جدًا حتى بعد ضغطها. اختار صورة أصغر.');
 return data;
}
function clearBookForm(){editingBookId=null;$('bookFormTitle').textContent='＋ إضافة كتاب جديد';['bookTitle','bookAuthor','bookPageCount','bookDescription','bookPages','bookCover','bookPdf'].forEach(id=>$(id).value='');$('cancelBookEdit').classList.add('hidden');$('saveBook').textContent='حفظ الكتاب';}
$('cancelBookEdit').onclick=clearBookForm;
$('saveBook').onclick=async()=>{const title=$('bookTitle').value.trim(),author=$('bookAuthor').value.trim(),description=$('bookDescription').value.trim(),pages=pagesFromText($('bookPages').value),manualPageCount=Number($('bookPageCount').value)||0,coverFile=$('bookCover').files[0],pdfFile=$('bookPdf').files[0];if(!title)return toast('اكتب عنوان الكتاب.');if(!pages.length&&!pdfFile&&!editingBookId)return toast('أضف نص صفحات الكتاب أو ملف PDF.');if(pdfFile&&pdfFile.type!=='application/pdf'&&!pdfFile.name.toLowerCase().endsWith('.pdf'))return toast('اختار ملف PDF صحيح.');const btn=$('saveBook');btn.disabled=true;$('bookFormStatus').textContent='جارٍ حفظ بيانات الكتاب...';try{let existing=booksCache.find(x=>x.id===editingBookId)||{};let coverUrl=existing.coverUrl||'',coverDataUrl=existing.coverDataUrl||'';if(coverFile)coverDataUrl=await compressBookCover(coverFile);let pdfData={pdfUrl:existing.pdfUrl||'',pdfPath:existing.pdfPath||'',pdfChunkIds:existing.pdfChunkIds||[],pdfStoredInFirestore:!!existing.pdfStoredInFirestore,pdfSize:existing.pdfSize||0,pdfName:existing.pdfName||''};if(pdfFile){pdfData=await savePdfInFirestore(pdfFile);}const payload={title,author,description,pages,pageCount:manualPageCount||pages.length||Number(existing.pageCount||0),coverUrl,coverDataUrl,...pdfData,uid:user.uid,updatedAt:serverTimestamp()};if(editingBookId){await setDoc(refDoc('books',editingBookId),payload,{merge:true});toast('تم تحديث الكتاب.');}else{await addItem('books',payload);toast('تمت إضافة الكتاب للمكتبة.');}clearBookForm();$('bookFormStatus').textContent='';}catch(e){showError('تعذر حفظ الكتاب',e);$('bookFormStatus').textContent=e.message||'حدث خطأ.';}finally{btn.disabled=false;}};
function editBook(id){const b=booksCache.find(x=>x.id===id);if(!b)return;editingBookId=id;$('bookFormTitle').textContent='✎ تعديل بيانات الكتاب';$('bookTitle').value=b.title||'';$('bookAuthor').value=b.author||'';$('bookPageCount').value=b.pageCount||'';$('bookDescription').value=b.description||'';$('bookPages').value=(b.pages||[]).join('\n\n=== صفحة جديدة ===\n\n');$('cancelBookEdit').classList.remove('hidden');$('saveBook').textContent='حفظ التعديلات';$('bookEditor').scrollIntoView({behavior:'smooth'});}
async function deleteBook(id){const b=booksCache.find(x=>x.id===id);if(!b||!confirm(`حذف كتاب «${b.title}»؟`))return;try{await deleteDoc(refDoc('books',id));toast('تم حذف الكتاب من المكتبة.');}catch(e){showError('تعذر حذف الكتاب (قد يكون أضافه الحساب الآخر)',e);}}
 async function openBook(id){
  const b=booksCache.find(x=>x.id===id);if(!b)return;
  activeBook=b;readerPageIndex=0;readerFontSize=18;readerLight=false;pdfDocument=null;
  if(pdfRenderTask){try{pdfRenderTask.cancel();}catch(e){}pdfRenderTask=null;}
  $('bookEditor').classList.add('hidden');$('bookList').classList.add('hidden');$('bookReader').classList.remove('hidden');
  $('readerTitle').textContent=b.title;$('readerAuthor').textContent=b.author||'';
  const hasPdf=!!(b.pdfUrl||b.pdfStoredInFirestore);
  $('readerPdf').classList.toggle('hidden',!b.pdfUrl);
  if(b.pdfUrl)$('readerPdf').href=b.pdfUrl;
  $('readerPdfCanvasWrap').classList.toggle('hidden',!hasPdf);
  $('readerPage').classList.toggle('hidden',hasPdf);
  $('readerTools').classList.toggle('hidden',hasPdf);
  $('readerNav').classList.toggle('hidden',!hasPdf&&!(b.pages||[]).length);
  if(hasPdf){
   $('readerPdfStatus').textContent='جارٍ تحميل الكتاب داخل التطبيق...';
   $('readerPdfCanvas').width=1;$('readerPdfCanvas').height=1;
   try{
    const progress=await getDoc(refDoc('bookProgress',`${user.uid}_${id}`));
    if(progress.exists())readerPageIndex=Math.max(0,Number(progress.data().page||0));
    const pdfjs=await getPdfJs();
    const pdfData=b.pdfStoredInFirestore?await loadPdfFromFirestore(b):null;
    const baseOptions={isEvalSupported:false,useSystemFonts:true,disableFontFace:false,cMapUrl:'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/cmaps/',cMapPacked:true,standardFontDataUrl:'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/standard_fonts/'};
    const pdfOptions=pdfData?{...baseOptions,data:pdfData}:{...baseOptions,url:b.pdfUrl};
    pdfDocument=await pdfjs.getDocument(pdfOptions).promise;
    readerPageIndex=Math.min(readerPageIndex,pdfDocument.numPages-1);
    $('readerPdfStatus').textContent='';$('readerNav').classList.remove('hidden');
    $('readerCount').textContent=`صفحة ${readerPageIndex+1} من ${pdfDocument.numPages}`;
    $('readerPrev').disabled=readerPageIndex===0;$('readerNext').disabled=readerPageIndex===pdfDocument.numPages-1;
    if(Number(b.pageCount)!==pdfDocument.numPages){b.pageCount=pdfDocument.numPages;setDoc(refDoc('books',id),{pageCount:pdfDocument.numPages,updatedAt:serverTimestamp()},{merge:true}).catch(e=>console.warn('save PDF page count',e));}
    await drawPdfPage();
   }catch(e){console.error('PDF reader error',e);$('readerPdfStatus').textContent='تعذر تحميل الكتاب داخل التطبيق. تأكد من اتصال الإنترنت ثم أعد المحاولة.';}
   return;
  }
  $('readerPdfStatus').textContent='';
  const pages=b.pages||[];
  if(!pages.length){$('readerPage').textContent='لا يوجد محتوى نصي أو ملف PDF لهذا الكتاب.';return;}
  try{const progress=await getDoc(refDoc('bookProgress',`${user.uid}_${id}`));if(progress.exists())readerPageIndex=Math.min(Math.max(0,Number(progress.data().page||0)),pages.length-1);}catch(e){console.warn('read progress',e);}
  drawReaderPage();
 }
 async function drawPdfPage(){
  if(!pdfDocument||!activeBook)return;
  readerPageIndex=Math.max(0,Math.min(readerPageIndex,pdfDocument.numPages-1));
  if(pdfRenderTask){try{pdfRenderTask.cancel();}catch(e){}}
  const page=await pdfDocument.getPage(readerPageIndex+1);const canvas=$('readerPdfCanvas');const context=canvas.getContext('2d',{alpha:false});
  const base=page.getViewport({scale:1});const maxWidth=Math.max(260,($('readerPdfCanvasWrap').clientWidth||window.innerWidth)-24);const scale=Math.min(2.5,Math.max(.7,maxWidth/base.width));const viewport=page.getViewport({scale});
  const outputScale=Math.min(2,window.devicePixelRatio||1);
  canvas.width=Math.floor(viewport.width*outputScale);canvas.height=Math.floor(viewport.height*outputScale);
  canvas.style.width=Math.floor(viewport.width)+'px';canvas.style.height=Math.floor(viewport.height)+'px';
  context.setTransform(outputScale,0,0,outputScale,0,0);
  pdfRenderTask=page.render({canvasContext:context,viewport});
  try{await pdfRenderTask.promise;}catch(e){if(e.name!=='RenderingCancelledException')throw e;return;}
  $('readerCount').textContent=`صفحة ${readerPageIndex+1} من ${pdfDocument.numPages}`;
  $('readerPrev').disabled=readerPageIndex===0;$('readerNext').disabled=readerPageIndex===pdfDocument.numPages-1;
  saveBookProgress('pdf');
 }
function drawReaderPage(){if(!activeBook)return;const pages=activeBook.pages||[];if(!pages.length)return;readerPageIndex=Math.max(0,Math.min(readerPageIndex,pages.length-1));$('readerPage').textContent=pages[readerPageIndex];$('readerPage').style.fontSize=readerFontSize+'px';$('readerPage').classList.remove('hidden');$('readerPage').classList.toggle('readerLight',readerLight);$('readerCount').textContent=`صفحة ${readerPageIndex+1} من ${pages.length}`;$('readerPrev').disabled=readerPageIndex===0;$('readerNext').disabled=readerPageIndex===pages.length-1;setDoc(refDoc('bookProgress',`${user.uid}_${activeBook.id}`),{uid:user.uid,bookId:activeBook.id,page:readerPageIndex,updatedAt:serverTimestamp()},{merge:true}).catch(e=>console.warn('save progress',e));}
$('readerPrev').onclick=()=>{readerPageIndex--;if(pdfDocument)drawPdfPage().catch(e=>showError('تعذر عرض الصفحة',e));else drawReaderPage();};$('readerNext').onclick=()=>{readerPageIndex++;if(pdfDocument)drawPdfPage().catch(e=>showError('تعذر عرض الصفحة',e));else drawReaderPage();};$('readerSmaller').onclick=()=>{readerFontSize=Math.max(14,readerFontSize-2);drawReaderPage();};$('readerLarger').onclick=()=>{readerFontSize=Math.min(28,readerFontSize+2);drawReaderPage();};$('readerTheme').onclick=()=>{readerLight=!readerLight;$('readerTheme').textContent=readerLight?'الوضع الداكن':'الوضع الفاتح';drawReaderPage();};$('closeReader').onclick=()=>{if(pdfRenderTask){try{pdfRenderTask.cancel();}catch(e){}pdfRenderTask=null;}pdfDocument=null;if(activePdfObjectUrl){URL.revokeObjectURL(activePdfObjectUrl);activePdfObjectUrl=null;}$('bookReader').classList.add('hidden');$('bookEditor').classList.remove('hidden');$('bookList').classList.remove('hidden');activeBook=null;};

/* ==============================
   QUIZ CHALLENGES
============================== */

$('sendQuiz').onclick=async()=>{
 const question=$('quizQuestion').value.trim();
 const answer=$('quizAnswer').value.trim();
 if(!question)return toast('اكتب سؤال التحدي الأول.');
 if(!answer)return toast('اكتب الإجابة الصحيحة في الخانة المخصصة لها.');
 const btn=$('sendQuiz');btn.disabled=true;
 try{
  await addItem('quizzes',{question,answer,author:user.email,authorUid:user.uid,attempts:{}});
  $('quizQuestion').value='';$('quizAnswer').value='';
  toast('تم إرسال التحدي للطرف الآخر.');
 }catch(e){showError('تعذر إرسال التحدي',e);}
 finally{btn.disabled=false;}
};

function renderQuizzes(items){
 $('quizList').innerHTML=items.slice().reverse().map(x=>{
  const mine=x.authorUid===user?.uid||(!x.authorUid&&x.author===user?.email);
  const attempt=x.attempts?.[user?.uid];
  let action='';
  if(mine){
   const solved=Object.values(x.attempts||{}).some(a=>a?.correct);
   action=`<div class="quizOwnerAnswer">الإجابة الصحيحة: <b>${escapeHTML(x.answer||'لم يتم تحديدها')}</b>${solved?'<p class="quizFeedback correct">✓ الطرف الآخر جاوب صح.</p>':''}</div>`;
  }else if(!x.answer){
   action='<p class="muted compact">صاحب السؤال لم يحدد الإجابة الصحيحة.</p>';
  }else if(attempt?.correct){
   action='<p class="quizFeedback correct">✓ إجابتك صحيحة!</p>';
  }else{
   action=`<div class="quizReply">
    <input type="text" maxlength="120" autocomplete="off" placeholder="اكتب إجابتك هنا..." data-quiz-input="${escapeHTML(x.id)}">
    <button class="primary" type="button" data-quiz-answer="${escapeHTML(x.id)}">إرسال الإجابة</button>
    ${attempt?.guess?'<small class="quizFeedback">مش هي دي، جرّب مرة تانية.</small>':''}
   </div>`;
  }
  return `<article class="entry quizEntry" data-quiz-entry="${escapeHTML(x.id)}">
   <div class="meta">${mine?'أنت صاحب التحدي':escapeHTML(x.author||'تحدي جديد')}</div>
   <b>${escapeHTML(x.question||'')}</b>
   ${action}
  </article>`;
 }).join('')||'<p class="muted">التحديات الجديدة هتظهر هنا.</p>';
}

$('quizList').addEventListener('click',async e=>{
 const btn=e.target.closest('[data-quiz-answer]');if(!btn)return;
 const id=btn.dataset.quizAnswer;
 const entry=btn.closest('[data-quiz-entry]');
 const input=entry?.querySelector('[data-quiz-input]');
 const guess=input?.value.trim()||'';
 if(!guess)return toast('اكتب إجابتك الأول.');
 btn.disabled=true;
 try{
  const correct=await runTransaction(db,async tx=>{
   const r=refDoc('quizzes',id),s=await tx.get(r);
   if(!s.exists())throw new Error('التحدي لم يعد موجودًا.');
   const d=s.data();
   if(d.authorUid===user.uid||(!d.authorUid&&d.author===user.email))throw new Error('مينفعش تجاوب على تحديك أنت.');
   const normalize=v=>String(v||'').toLocaleLowerCase('ar').normalize('NFKD')
    .replace(/[\u064B-\u065F\u0670]/g,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي')
    .replace(/ة/g,'ه').replace(/[\s\p{P}\p{S}]/gu,'');
   const isCorrect=normalize(guess)===normalize(d.answer);
   const attempts={...(d.attempts||{}),[user.uid]:{guess,correct:isCorrect}};
   tx.set(r,{...d,attempts,updatedAt:serverTimestamp()});
   return isCorrect;
  });
  toast(correct?'إجابة صحيحة! أحسنت.':'إجابة غير صحيحة، جرّب مرة تانية.');
 }catch(err){
  showError('تعذر إرسال الإجابة',err);
 }
 finally{btn.disabled=false;}
});


/* ==============================
   VOICE MESSAGES
============================== */

$('recordBtn').onclick=async()=>{
 if(!recording){
  if(
   !navigator.mediaDevices?.getUserMedia||
   !window.MediaRecorder
  ){
   return toast('تسجيل الصوت غير مدعوم. افتح التطبيق من Chrome عبر HTTPS.');
  }

  try{
   recordStream=await navigator.mediaDevices.getUserMedia({
    audio:true
   });

   const mime=[
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4'
   ].find(t=>MediaRecorder.isTypeSupported(t));

   recorder=new MediaRecorder(
    recordStream,
    mime?{mimeType:mime}:undefined
   );

   const chunks=[];

   recorder.ondataavailable=e=>{
    if(e.data.size)chunks.push(e.data);
   };

   recorder.onerror=e=>{
    showError('حدث خطأ في التسجيل',e.error);
   };

   recorder.onstop=async()=>{
    try{
     const blob=new Blob(chunks,{
      type:recorder.mimeType||'audio/webm'
     });

     if(!blob.size)
      throw new Error('التسجيل فارغ');

     const ext=blob.type.includes('mp4')
      ?'m4a'
      :'webm';

     const file=new File(
      [blob],
      `voice-${Date.now()}.${ext}`,
      {type:blob.type}
     );

     const media=await uploadMedia(file,'voice');

     await addItem('messages',{
      text:'🎙 رسالة صوتية',
      ...media
     });

     $('recordState').textContent='تم إرسال التسجيل';
     toast('تم إرسال الرسالة الصوتية');

    }catch(e){
     showError('تعذر إرسال التسجيل',e);
    }finally{
     recordStream?.getTracks().forEach(t=>t.stop());

     recordStream=null;
     recorder=null;
     recording=false;

     $('recordBtn').textContent='🎙 تسجيل صوتي';
    }
   };

   recorder.start();
   recording=true;

   $('recordBtn').textContent='■ إيقاف وإرسال';
   $('recordState').textContent='جاري التسجيل... اضغط لإيقافه وإرساله';

  }catch(e){
   showError('لم نتمكن من فتح الميكروفون',e);
  }

 }else{
  recording=false;
  $('recordBtn').disabled=true;

  recorder.stop();

  $('recordBtn').disabled=false;
 }
};


/* ==============================
   NAVIGATION AND SETTINGS
============================== */

function setPage(page){
 document.querySelectorAll('.page').forEach(x=>{
  x.classList.remove('active');
 });

 if([
  'chat',
  'stories',
  'memories',
  'games',
  'library',
  'moments'
 ].includes(page)){
  $(page).classList.add('active');

  document.querySelectorAll('.nav button').forEach(x=>{
   x.classList.toggle(
    'selected',
    x.dataset.page===page
   );
  });

  $('menu').classList.add('hidden');
  return;
 }

 const titles={
  profile:'الملف الشخصي',
  settings:'الإعدادات',
  theme:'المظهر والخلفية',
  notifications:'الإشعارات',
  privacy:'الخصوصية والأمان',
  about:'حول التطبيق',
  library:'المكتبة الإلكترونية'
 };

 $('otherTitle').textContent=titles[page]||'الإعدادات';

 renderSettings(page);

 $('other').classList.add('active');
 $('menu').classList.add('hidden');

 document.querySelectorAll('.nav button').forEach(x=>{
  x.classList.remove('selected');
 });
}

document.querySelectorAll('.nav [data-page]').forEach(b=>{
 b.onclick=()=>setPage(b.dataset.page);
});

document.querySelectorAll('.menu [data-page]').forEach(b=>{
 b.onclick=()=>setPage(b.dataset.page);
});

$('menuBtn').onclick=()=>{
 $('menu').classList.toggle('hidden');
};

$('profileQuick').onclick=()=>{
 setPage('profile');
};

$('backHome').onclick=()=>{
 setPage('chat');
};

document.addEventListener('click',e=>{
 if(
  !$('menu').contains(e.target)&&
  !$('menuBtn').contains(e.target)
 ){
  $('menu').classList.add('hidden');
 }
});

$('logout').onclick=()=>signOut(auth);


/* ==============================
   PROFILE
============================== */

function renderProfile(){
 const saved=localStorage.getItem('jj_display_name')||
  user?.displayName||
  '';

 $('profileQuick').textContent=
  (saved||user?.email||'J')
   .slice(0,1)
   .toUpperCase();
}

function row(title,desc,control){
 return`
  <div class="settingRow">
   <div>
    <strong>${title}</strong>
    <small>${desc}</small>
   </div>
   ${control}
  </div>
 `;
}


/* ==============================
   SETTINGS
============================== */

function renderSettings(page){
 const c=$('otherContent');

 if(page==='profile'){
  const name=localStorage.getItem('jj_display_name')||
   user.displayName||
   '';

  c.innerHTML=`
   ${row('الحساب',escapeHTML(user.email),'')}

   <label class="settingsField">
    الاسم الظاهر
    <input
     id="displayName"
     value="${escapeHTML(name)}"
     placeholder="اكتب اسمك"
    >
   </label>

   <button class="primary" id="saveProfile">
    حفظ الملف الشخصي
   </button>
  `;

  $('saveProfile').onclick=async()=>{
   const n=$('displayName').value.trim();

   try{
    await updateProfile(auth.currentUser,{
     displayName:n
    });

    localStorage.setItem('jj_display_name',n);

    $('hello').textContent=`أهلًا ${n||'بعودتك'}`;

    renderProfile();

    toast('تم حفظ الاسم');

   }catch(e){
    showError('تعذر حفظ الملف',e);
   }
  };

  return;
 }

 if(page==='settings'){
  c.innerHTML=`
   ${row(
    'اللغة',
    'واجهة التطبيق باللغة العربية',
    '<span class="tag">العربية</span>'
   )}

   ${row(
    'تنبيهات داخل التطبيق',
    'إظهار رسائل التأكيد والتنبيهات',
    '<span class="tag">مفعّلة</span>'
   )}

   <button class="softButton" id="clearLocal">
    مسح تفضيلات هذا الجهاز
   </button>
  `;

  $('clearLocal').onclick=()=>{
   localStorage.removeItem('jj_display_name');
   localStorage.removeItem('jj_theme');

   toast('تم مسح التفضيلات المحلية');

   renderProfile();
  };

  return;
 }

 if(page==='theme'){
  const current=localStorage.getItem('jj_theme')||'dark';

  c.innerHTML=`
   <p class="muted">
    اختار المظهر الذي تفضله. التغيير يُحفظ على هذا الجهاز.
   </p>

   <div class="settingRow">
    <div>
     <strong>ليلي داكن</strong>
     <small>الخلفية الافتراضية</small>
    </div>
    <button data-theme="dark">تطبيق</button>
   </div>

   <div class="settingRow">
    <div>
     <strong>رمادي هادئ</strong>
     <small>درجات رمادية أفتح</small>
    </div>
    <button data-theme="slate">تطبيق</button>
   </div>

   <div class="settingRow">
    <div>
     <strong>دافئ</strong>
     <small>لمسات بلون رملي</small>
    </div>
    <button data-theme="warm">تطبيق</button>
   </div>
  `;

  c.querySelectorAll('[data-theme]').forEach(b=>{
   b.onclick=()=>applyTheme(b.dataset.theme);
  });

  applyTheme(current);

  return;
 }

 if(page==='notifications'){
  c.innerHTML=`
   <p class="muted">
    يمكن تفعيل إشعارات المتصفح لهذا الجهاز.
    الإشعارات الفورية بالخلفية تحتاج إعداد Firebase Cloud Messaging منفصلًا.
   </p>

   <button class="primary" id="enableNotifs">
    طلب إذن الإشعارات
   </button>

   <p id="notifStatus" class="muted"></p>
  `;

  $('notifStatus').textContent=
   'الحالة الحالية: '+
   (('Notification'in window)
    ?Notification.permission
    :'غير مدعوم');

  $('enableNotifs').onclick=async()=>{
   if(!('Notification'in window))
    return toast('المتصفح لا يدعم الإشعارات');

   const p=await Notification.requestPermission();

   $('notifStatus').textContent='الحالة: '+p;

   toast(
    p==='granted'
     ?'تم السماح بالإشعارات'
     :'لم يتم السماح بالإشعارات'
   );
  };

  return;
 }

 if(page==='privacy'){
  c.innerHTML=`
   <div class="settingRow">
    <div>
     <strong>حسابك المصرّح به</strong>
     <small>${escapeHTML(user.email)}</small>
    </div>

    <span class="tag">مسموح</span>
   </div>

   <p class="muted">
    الوصول مقصور على معرّفي الحسابين المضافين إلى قواعد Firebase.
    لا تشارك كلمة مرورك أو رموز تسجيل الدخول.
   </p>
  `;

  return;
 }

 c.innerHTML=`
  <div class="settingRow">
   <div>
    <strong>Jasser & Jana</strong>
    <small>
     مساحة خاصة للمحادثة والقصص والذكريات والألعاب.
    </small>
   </div>

   <span class="tag">الإصدار 2.0</span>
  </div>

  <p class="muted">
   تم تطوير الواجهة لتعمل على الهاتف والكمبيوتر كـ PWA.
  </p>
 `;
}


/* ==============================
   THEMES
============================== */

function applyTheme(theme){
 const themes={
  dark:[
   '#111318',
   '#1b1e25',
   '#232832',
   '#d5b58c'
  ],

  slate:[
   '#171b22',
   '#242a34',
   '#303846',
   '#a9c4d8'
  ],

  warm:[
   '#1c1916',
   '#29231e',
   '#393027',
   '#d9b58b'
  ]
 };

 const v=themes[theme]||themes.dark;

 document.documentElement.style.setProperty('--bg',v[0]);
 document.documentElement.style.setProperty('--surface',v[1]);
 document.documentElement.style.setProperty('--surface2',v[2]);
 document.documentElement.style.setProperty('--accent',v[3]);

 localStorage.setItem('jj_theme',theme);
}

const savedTheme=localStorage.getItem('jj_theme');

if(savedTheme)applyTheme(savedTheme);


/* ==============================
   SERVICE WORKER
============================== */

if(
 'serviceWorker'in navigator&&
 location.protocol.startsWith('http')
 ){
 window.addEventListener('load',()=>{
  navigator.serviceWorker.register('./sw.js')
   .catch(e=>console.warn('SW',e));
 });
}
