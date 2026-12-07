
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {getAuth,signInWithEmailAndPassword,onAuthStateChanged,signOut,updateProfile} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {getFirestore,collection,addDoc,deleteDoc,onSnapshot,query,orderBy,serverTimestamp,doc,setDoc,runTransaction,limit} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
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

 await uploadBytes(storageRef,file,{
  contentType:file.type||'application/octet-stream'
 });

 return{
  url:await getDownloadURL(storageRef),
  type:file.type||'application/octet-stream',
  name:file.name,
  path
 };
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

 listenGame();
 listenRps();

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
   QUIZ CHALLENGES
============================== */

$('sendQuiz').onclick=async()=>{
 const question=$('quizQuestion').value.trim();
 const answer=$('quizAnswer').value.trim();

 if(!question)
  return toast('اكتب سؤال التحدي');

 try{
  await addItem('quizzes',{
   question,
   answer,
   author:user.email
  });

  $('quizQuestion').value='';
  $('quizAnswer').value='';

  toast('تم إرسال التحدي');

 }catch(e){
  showError('تعذر إرسال التحدي',e);
 }
};

function renderQuizzes(items){
 $('quizList').innerHTML=items.slice().reverse().map(x=>`
  <article class="entry">
   <div class="meta">${escapeHTML(x.author||'')}</div>
   <b>${escapeHTML(x.question)}</b>
   ${x.answer?`<p>${escapeHTML(x.answer)}</p>`:''}
  </article>
 `).join('')||'<p class="muted">التحديات الجديدة هتظهر هنا.</p>';
}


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
  about:'حول التطبيق'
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
