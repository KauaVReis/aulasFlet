import { initializeApp } from "https://www.gstatic.com/firebasejs/12.12.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged }
    from "https://www.gstatic.com/firebasejs/12.12.0/firebase-auth.js";
import {
    getFirestore, doc, setDoc, getDoc, collection,
    query, where, getDocs, orderBy, addDoc, serverTimestamp, deleteDoc,
    onSnapshot, updateDoc, arrayUnion, arrayRemove
}
    from "https://www.gstatic.com/firebasejs/12.12.0/firebase-firestore.js";

// --- Configuração Firebase ---
const firebaseConfig = {
    apiKey: "AIzaSyBcfJeAc8k8LuSxlR2f77LbFH1mC_Z8wBc",
    authDomain: "gestaodiario-d478b.firebaseapp.com",
    projectId: "gestaodiario-d478b",
    storageBucket: "gestaodiario-d478b.firebasestorage.app",
    messagingSenderId: "26897704019",
    appId: "1:26897704019:web:7746f905bf51d2401212a6",
    measurementId: "G-9PMW6TGK4P"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const provider = new GoogleAuthProvider();

// --- Globais ---
let currentUser = null;
let currentUserData = null; // Documento Firestore do usuário
let currentRoomId = null;
let currentRoomData = null;
let currentReportDetailId = null; // Para tela do professor
let studentsList = []; // Cache listagem para filtros
let currentTeacherDateStr = null; // Data selecionada no Teacher Dashboard

// Configuração da Sala Padrão (Migração)
const DEFAULT_ROOM_NAME = "TDS-25";
const DEFAULT_ROOM_CODE = "TDS25X";

const views = ['loading-view', 'login-view', 'student-view', 'student-history-view', 'teacher-view', 'report-detail-view', 'room-selection-view', 'mural-view'];

// Torna funções globais para serem chamadas no HTML (ex: onclick="...")
window.navigateTo = navigateTo;
window.filterStudents = filterStudents;
window.openStudentReport = openStudentReport;
window.switchMode = switchMode;
window.toggleLike = toggleLike;
window.handleCreatePost = handleCreatePost;


// --- Utilitários ---
window.copyRoomCode = function () {
    const code = document.getElementById('display-room-code').textContent;
    if (!code || code === '----') return;
    navigator.clipboard.writeText(code).then(() => {
        const btn = document.querySelector('button[onclick="copyRoomCode()"] span');
        btn.textContent = 'check';
        setTimeout(() => btn.textContent = 'content_copy', 2000);
    });
};

// Utilitário para evitar injeção de código (XSS)
function escapeHTML(str) {
    if (!str) return "";
    const p = document.createElement('p');
    p.textContent = str;
    return p.innerHTML;
}

window.shareRoomCode = async function () {
    const code = document.getElementById('display-room-code').textContent;
    const name = document.getElementById('display-room-name').textContent;
    if (!code || code === '----') return;

    const shareData = {
        title: 'Convite para Sala de Aula',
        text: `Olá! Entre na minha sala "${name}" no Diário de Turma usando o código: ${code}`,
        url: window.location.href
    };

    try {
        if (navigator.share) {
            await navigator.share(shareData);
        } else {
            // Fallback para WhatsApp
            const text = encodeURIComponent(shareData.text);
            window.open(`https://wa.me/?text=${text}`);
        }
    } catch (err) {
        console.error(err);
    }
};


function navigateTo(viewId) {

    views.forEach(v => {
        const el = document.getElementById(v);
        if (el) {
            if (v === viewId) el.classList.remove('hidden-view');
            else el.classList.add('hidden-view');
        }
    });

    if (viewId === 'room-selection-view') {
        const title = document.getElementById('room-selection-title');
        if (title) {
            if (currentUserData?.email === 'elkaua1227@gmail.com' || currentUserData?.email === 'rafael.adriano2801@gmail.com') {
                title.textContent = "Salas do Sistema";
            } else if (currentUserData?.role === 'professor') {
                title.textContent = "Minhas Salas";
            } else {
                title.textContent = "Entrar em uma Sala";
            }
        }
    }

    if (viewId === 'login-view' || viewId === 'loading-view' || viewId === 'room-selection-view') {
        document.getElementById('app-header').classList.add('hidden-view');
    } else {
        document.getElementById('app-header').classList.remove('hidden-view');
    }

    // Sub-Header de Navegação da Sala
    const classroomNav = document.getElementById('classroom-nav');
    const isClassroomView = ['student-view', 'teacher-view', 'mural-view', 'report-detail-view', 'student-history-view'].includes(viewId);
    if (classroomNav) {
        if (isClassroomView) classroomNav.classList.remove('hidden-view');
        else classroomNav.classList.add('hidden-view');
    }
}

function getTodayStr() {
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${mm}-${dd}`;
}

const moodEmojis = {
    otimo: "😄", bem: "🙂", mais_ou_menos: "😐", ruim: "😞"
};
const moodLabels = {
    otimo: "Ótimo", bem: "Bem", mais_ou_menos: "Mais ou menos", ruim: "Ruim"
};

// --- Autenticação ---
onAuthStateChanged(auth, async (user) => {
    if (user) {
        currentUser = user;
        const userRef = doc(db, "users", user.uid);
        const userSnap = await getDoc(userRef);

        if (userSnap.exists()) {
            currentUserData = userSnap.data();

            // Migração automática para quem não tem sala
            if (!currentUserData.roomId) {
                await ensureDefaultRoom();
                const joined = currentUserData.joinedRoomIds || [];
                if (!joined.includes('room_tds_25')) joined.push('room_tds_25');

                await setDoc(userRef, {
                    roomId: 'room_tds_25',
                    joinedRoomIds: joined
                }, { merge: true });

                currentUserData.roomId = 'room_tds_25';
                currentUserData.joinedRoomIds = joined;
            }


            currentRoomId = currentUserData.roomId;

            // Garante que a sala atual esteja na lista de acesso rápido
            if (currentRoomId) {
                let joined = currentUserData.joinedRoomIds || [];

                if (!joined.includes(currentRoomId)) {
                    joined.push(currentRoomId);
                    await setDoc(userRef, { joinedRoomIds: joined }, { merge: true });
                    currentUserData.joinedRoomIds = joined;
                }
            }

            await fetchRoomData(currentRoomId);


            // Carregar salas para Acesso Rápido
            await loadQuickRooms();

            document.getElementById('user-name').textContent = user.displayName;

            document.getElementById('user-avatar').src = user.photoURL || '';
            document.getElementById('user-info').classList.remove('hidden');

            // Decisão dinâmica de papel (Professor se for dono da sala, Aluno caso contrário)
            await decideAndInitializeHome();
        } else {
            // Novo Usuário: Cadastro e Seleção de Sala

            let roleToAssign = 'aluno';
            const teacherSnap = await getDoc(doc(db, "admin_teachers", user.email.toLowerCase()));
            if (teacherSnap.exists() || user.email === 'elkaua1227@gmail.com' || user.email === 'rafael.adriano2801@gmail.com') {
                roleToAssign = 'professor';
            }

            currentUserData = {
                uid: user.uid,
                name: user.displayName,
                email: user.email,
                photoURL: user.photoURL,
                role: roleToAssign,
                createdAt: new Date().toISOString(),
                roomId: null
            };

            await setDoc(userRef, currentUserData);
            navigateTo('room-selection-view');
            if (roleToAssign === 'professor') {
                document.getElementById('create-room-option').classList.remove('hidden');
            }
        }
    } else {
        currentUser = null;
        currentUserData = null;
        navigateTo('login-view');
    }
});

document.getElementById('btn-login').addEventListener('click', () => {
    navigateTo('loading-view');
    signInWithPopup(auth, provider).catch(err => {
        console.error(err);
        alert("Erro ao fazer login: " + err.message);
        navigateTo('login-view');
    });
});

document.getElementById('btn-logout').addEventListener('click', () => {
    signOut(auth);
});

async function ensureDefaultRoom() {

    const roomRef = doc(db, "rooms", "room_tds_25");
    const roomSnap = await getDoc(roomRef);
    if (!roomSnap.exists()) {
        await setDoc(roomRef, {
            id: 'room_tds_25',
            name: DEFAULT_ROOM_NAME,
            code: DEFAULT_ROOM_CODE,
            teacherId: 'master',
            createdAt: new Date().toISOString()
        });
    }
}

async function fetchRoomData(roomId) {
    if (!roomId) return;
    try {
        const roomSnap = await getDoc(doc(db, "rooms", roomId));
        if (roomSnap.exists()) {
            currentRoomData = roomSnap.data();

            // Atualizar Badge de troca de sala
            const badge = document.getElementById('current-room-badge');
            if (badge) {
                badge.textContent = currentRoomData.name;
                badge.classList.remove('hidden');
            }

            // Atualizar Card de Info (se estiver no Teacher View)
            const nameEl = document.getElementById('display-room-name');
            const codeEl = document.getElementById('display-room-code');
            if (nameEl) nameEl.textContent = currentRoomData.name;
            if (codeEl) codeEl.textContent = currentRoomData.code;
        }
    } catch (err) {
        console.error("Erro ao buscar dados da sala:", err);
    }
}


// --- Funções de Sala ---
window.handleJoinRoom = async function () {
    const code = document.getElementById('input-room-code').value.trim().toUpperCase();
    if (!code) return alert("Digite o código da sala.");

    try {
        const q = query(collection(db, "rooms"), where("code", "==", code));
        const snap = await getDocs(q);

        if (snap.empty) {
            return alert("Sala não encontrada. Verifique o código.");
        }

        const roomData = snap.docs[0].data();

        // Salva na lista de salas visitadas (para aluno)
        let joined = currentUserData.joinedRoomIds || [];
        if (!joined.includes(roomData.id)) {
            joined.push(roomData.id);
        }

        await setDoc(doc(db, "users", currentUser.uid), {
            roomId: roomData.id,
            joinedRoomIds: joined
        }, { merge: true });

        currentUserData.roomId = roomData.id;
        currentUserData.joinedRoomIds = joined;
        currentRoomId = roomData.id;
        await fetchRoomData(currentRoomId);

        await decideAndInitializeHome();



    } catch (err) {
        console.error(err);
        alert("Erro ao entrar na sala.");
    }
};

async function loadQuickRooms() {
    const container = document.getElementById('quick-rooms-container');
    const list = document.getElementById('quick-rooms-list');
    list.innerHTML = '';

    let rooms = [];
    try {
        // Salas que o usuário criou (Professor)
        if (currentUserData.role === 'professor') {
            const q = query(collection(db, "rooms"), where("teacherId", "==", currentUser.uid));
            const snap = await getDocs(q);
            snap.forEach(d => rooms.push(d.data()));
        }

        // Salas que o usuário entrou/visitou (Aluno ou Professor convidado)
        if (currentUserData.joinedRoomIds && currentUserData.joinedRoomIds.length > 0) {
            for (const rid of currentUserData.joinedRoomIds) {
                // Evita duplicatas se já pegou via teacherId
                if (rooms.find(r => r.id === rid)) continue;

                const rSnap = await getDoc(doc(db, "rooms", rid));
                if (rSnap.exists()) rooms.push(rSnap.data());
            }
        }

        if (rooms.length > 0) {

            container.classList.remove('hidden');
            rooms.forEach(room => {
                const div = document.createElement('div');
                div.className = "flex items-center justify-between p-4 bg-[#f2f5f9] dark:bg-zinc-950 rounded-2xl hover:bg-primary/5 transition-all cursor-pointer group border border-transparent hover:border-primary/20";
                div.onclick = () => selectQuickRoom(room.id);
                div.innerHTML = `
                    <div class="flex items-center gap-3">
                        <div class="w-10 h-10 bg-primary/10 rounded-full flex items-center justify-center">
                            <span class="material-symbols-outlined text-primary text-xl">meeting_room</span>
                        </div>
                        <div class="text-left">
                            <p class="font-bold text-primary dark:text-white text-sm">${room.name}</p>
                            <p class="text-[10px] uppercase font-black text-on-surface-variant tracking-wider">${room.code}</p>
                        </div>
                    </div>
                    <span class="material-symbols-outlined text-primary/40 group-hover:text-primary transition-colors">arrow_forward_ios</span>
                `;
                list.appendChild(div);
            });
        } else {
            container.classList.add('hidden');
        }
    } catch (err) {
        console.error("Erro ao carrergar salas rápidas:", err);
    }
}

async function selectQuickRoom(roomId) {
    navigateTo('loading-view');
    await setDoc(doc(db, "users", currentUser.uid), { roomId: roomId }, { merge: true });
    currentUserData.roomId = roomId;
    currentRoomId = roomId;
    await fetchRoomData(roomId);
    await decideAndInitializeHome();
}


async function decideAndInitializeHome() {
    const isOwner = currentRoomData?.teacherId === currentUser.uid;
    const isAssistant = currentRoomData?.assistants?.includes(currentUser.uid);
    const isMasterAdmin = currentUser.email === 'elkaua1227@gmail.com' || currentUser.email === 'rafael.adriano2801@gmail.com';

    // Mostra/Oculta controles de Admin Master baseados no e-mail, independente da sala
    const adminControls = document.getElementById('admin-controls');
    const tabAdmin = document.getElementById('tab-admin');

    if (isMasterAdmin) {
        if (adminControls) adminControls.classList.remove('hidden');
        if (tabAdmin) tabAdmin.classList.remove('hidden');
    } else {
        if (adminControls) adminControls.classList.add('hidden');
        if (tabAdmin) tabAdmin.classList.add('hidden');
    }

    if (isOwner || isAssistant || isMasterAdmin) {
        await initializeTeacherHome();
    } else {
        await initializeStudentHome();
    }
}


window.openManageRoomModal = async function () {
    if (currentRoomData.teacherId !== currentUser.uid) {
        return alert("Apenas o proprietário da sala pode gerenciar colaboradores.");
    }
    const modal = document.getElementById('modal-manage-room');
    modal.classList.remove('hidden-view');
    modal.classList.add('flex');
    renderAssistants();
};

async function renderAssistants() {
    const list = document.getElementById('assistants-list');
    list.innerHTML = '<div class="text-xs text-on-surface-variant animate-pulse">Carregando...</div>';

    const assistantIds = currentRoomData.assistants || [];
    if (assistantIds.length === 0) {
        list.innerHTML = '<div class="text-xs text-on-surface-variant italic">Nenhum colaborador adicionado.</div>';
        return;
    }

    list.innerHTML = '';
    for (const uid of assistantIds) {
        try {
            const uSnap = await getDoc(doc(db, "users", uid));
            const u = uSnap.data();
            const div = document.createElement('div');
            div.className = "flex items-center justify-between p-3 bg-[#f2f5f9] dark:bg-zinc-950 rounded-2xl";
            div.innerHTML = `
                <div class="flex items-center gap-2 overflow-hidden">
                    <img src="${u.photoURL || ''}" class="w-6 h-6 rounded-full">
                    <div class="overflow-hidden">
                        <p class="text-xs font-bold truncate">${u.name}</p>
                        <p class="text-[9px] text-on-surface-variant truncate">${u.email}</p>
                    </div>
                </div>
                <button onclick="removeAssistantTeacher('${uid}')" class="p-1 text-error hover:bg-red-50 rounded-lg transition-all">
                    <span class="material-symbols-outlined text-[18px]">person_remove</span>
                </button>
            `;
            list.appendChild(div);
        } catch (e) { }
    }
}

window.addAssistantTeacher = async function () {
    const email = document.getElementById('input-assistant-email').value.trim().toLowerCase();
    if (!email) return alert("Digite o e-mail do professor.");

    try {
        const q = query(collection(db, "users"), where("email", "==", email), where("role", "==", "professor"));
        const snap = await getDocs(q);
        if (snap.empty) return alert("Professor não encontrado ou e-mail inválido. O usuário precisa ter o cargo de Professor.");

        const assistantUid = snap.docs[0].id;
        if (assistantUid === currentUser.uid) return alert("Você já é o proprietário!");

        let assistants = currentRoomData.assistants || [];
        if (assistants.includes(assistantUid)) return alert("Este professor já é um colaborador.");

        assistants.push(assistantUid);
        await setDoc(doc(db, "rooms", currentRoomId), { assistants: assistants }, { merge: true });

        currentRoomData.assistants = assistants;
        document.getElementById('input-assistant-email').value = '';
        renderAssistants();
        alert("Professor adicionado como colaborador!");
    } catch (err) {
        console.error(err);
        alert("Erro ao adicionar colaborador.");
    }
};

window.removeAssistantTeacher = async function (uid) {
    if (!confirm("Remover este colaborador?")) return;
    try {
        let assistants = currentRoomData.assistants.filter(id => id !== uid);
        await setDoc(doc(db, "rooms", currentRoomId), { assistants: assistants }, { merge: true });
        currentRoomData.assistants = assistants;
        renderAssistants();
    } catch (err) {
        console.error(err);
        alert("Erro ao remover colaborador.");
    }
};



window.handleCreateRoom = async function () {

    const name = document.getElementById('input-new-room-name').value.trim();
    if (!name) return alert("Digite o nome da sala.");

    const id = "room_" + Math.random().toString(36).substr(2, 9);
    const code = name.substr(0, 3).toUpperCase() + Math.floor(100 + Math.random() * 900);

    try {
        await setDoc(doc(db, "rooms", id), {
            id,
            name,
            code,
            teacherId: currentUser.uid,
            teacherName: currentUser.displayName,
            teacherEmail: currentUser.email,
            createdAt: new Date().toISOString()
        });


        await setDoc(doc(db, "users", currentUser.uid), { roomId: id }, { merge: true });

        alert(`Sala criada! Código de acesso: ${code}`);
        currentUserData.roomId = id;
        currentRoomId = id;
        await fetchRoomData(currentRoomId);
        closeCreateRoomModal();
        initializeTeacherHome();
    } catch (err) {
        console.error(err);
        alert("Erro ao criar sala.");
    }
};

window.showCreateRoomModal = function () {
    document.getElementById('modal-create-room').classList.remove('hidden');
    document.getElementById('modal-create-room').classList.add('flex');
}
window.closeCreateRoomModal = function () {
    document.getElementById('modal-create-room').classList.add('hidden');
    document.getElementById('modal-create-room').classList.remove('flex');
}


document.getElementById('btn-switch-room')?.addEventListener('click', () => {
    navigateTo('room-selection-view');
    if (currentUserData.role === 'professor') document.getElementById('create-room-option').classList.remove('hidden');
});


// --- ALUNO: Dashboard e Envio ---
async function initializeStudentHome() {
    navigateTo('student-view');
    const todayStr = getTodayStr();
    // Tenta primeiro o novo formato (com roomId)
    const newReportId = `${currentUser.uid}_${currentRoomId}_${todayStr}`;
    let snap = await getDoc(doc(db, "reports", newReportId));

    // Se não achar e for a sala padrão, tenta o formato legado (sem roomId no ID)
    if (!snap.exists() && currentRoomId === 'room_tds_25') {
        const legacyId = `${currentUser.uid}_${todayStr}`;
        snap = await getDoc(doc(db, "reports", legacyId));
    }

    if (snap.exists()) {
        showStudentReportSent(snap.data());
    } else {
        showStudentReportForm();
    }


    // Preparar calendário silenciosamente
    renderHistoryCalendar();
}

function showStudentReportSent(data) {
    document.getElementById('student-report-form').classList.add('hidden-view');
    document.getElementById('student-report-sent').classList.remove('hidden-view');

    document.getElementById('sent-mood-icon').textContent = moodEmojis[data.mood] || "❓";
    document.getElementById('sent-mood-label').textContent = moodLabels[data.mood] || "Desconhecido";
    document.getElementById('sent-what').textContent = data.whatHappened;

    if (data.learned) {
        document.getElementById('sent-learned-container').classList.remove('hidden-view');
        document.getElementById('sent-learned').textContent = data.learned;
    } else {
        document.getElementById('sent-learned-container').classList.add('hidden-view');
    }

    if (data.teacherComment) {
        document.getElementById('sent-teacher-comment-container').classList.remove('hidden-view');
        document.getElementById('sent-teacher-comment').textContent = data.teacherComment;
    } else {
        document.getElementById('sent-teacher-comment-container').classList.add('hidden-view');
    }
}

function showStudentReportForm() {
    document.getElementById('student-report-sent').classList.add('hidden-view');
    document.getElementById('student-report-form').classList.remove('hidden-view');

    const inputWhat = document.getElementById('input-what');
    const charCount = document.getElementById('char-count');
    const btnSubmit = document.getElementById('btn-submit-report');

    inputWhat.addEventListener('input', () => {
        const len = inputWhat.value.trim().length;
        charCount.textContent = len;

        if (len >= 25) {
            charCount.classList.remove('text-on-surface-variant');
            charCount.classList.add('text-secondary', 'font-bold');
            btnSubmit.disabled = false;
        } else {
            charCount.classList.add('text-on-surface-variant');
            charCount.classList.remove('text-secondary', 'font-bold');
            btnSubmit.disabled = true;
        }
    });

    document.getElementById('student-report-form').onsubmit = async (e) => {
        e.preventDefault();

        if (inputWhat.value.trim().length < 25) {
            alert('Por favor, escreva pelo menos 25 caracteres para registrar seu dia.');
            return;
        }

        const moodInput = document.querySelector('input[name="mood"]:checked');
        if (!moodInput) {
            alert('Por favor, selecione como você se sentiu hoje.');
            return;
        }

        btnSubmit.disabled = true;
        btnSubmit.textContent = "Enviando...";

        const today = getTodayStr();
        const reportData = {
            studentId: currentUser.uid,
            studentName: currentUser.displayName,
            studentPhoto: currentUser.photoURL,
            date: today,
            whatHappened: inputWhat.value.trim(),
            mood: moodInput.value,
            learned: document.getElementById('input-learned').value.trim() || null,
            teacherComment: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            roomId: currentRoomId
        };

        try {
            const reportId = `${currentUser.uid}_${currentRoomId}_${today}`;
            await setDoc(doc(db, "reports", reportId), reportData);
            showStudentReportSent(reportData);

            renderHistoryCalendar(); // Update calendar
        } catch (err) {
            console.error(err);
            alert("Falha ao salvar. Tente novamente.");
            btnSubmit.disabled = false;
            btnSubmit.textContent = "Enviar Relatório";
        }
    };
}

// --- ALUNO: Histórico (Calendário) ---
async function renderHistoryCalendar() {
    const todayStr = getTodayStr();
    const d = new Date();
    const year = d.getFullYear();
    const month = d.getMonth();

    // Obter relatórios do usuário na sala atual
    const q = query(collection(db, "reports"),
        where("studentId", "==", currentUser.uid),
        where("roomId", "==", currentRoomId)
    );
    const querySnapshot = await getDocs(q);
    const reportsMap = {};
    querySnapshot.forEach(doc => {
        reportsMap[doc.data().date] = doc.data();
    });

    // Suporte legado para sala TDS-25
    if (currentRoomId === 'room_tds_25') {
        const qLegacy = query(collection(db, "reports"), where("studentId", "==", currentUser.uid));
        const legacySnap = await getDocs(qLegacy);
        legacySnap.forEach(doc => {
            const data = doc.data();
            if (!data.roomId && !reportsMap[data.date]) {
                reportsMap[data.date] = data;
            }
        });
    }


    // Render Calendário
    document.getElementById('calendar-month-year').textContent = new Date(year, month).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const firstDayIndex = new Date(year, month, 1).getDay(); // 0(Sun) - 6(Sat)

    const grid = document.getElementById('calendar-grid');
    grid.innerHTML = '';

    // Empty spaces
    for (let i = 0; i < firstDayIndex; i++) {
        grid.innerHTML += `<div></div>`;
    }

    const todayDate = new Date();

    for (let i = 1; i <= daysInMonth; i++) {
        const loopDateConfig = new Date(year, month, i);
        // Formato YYYY-MM-DD local manual para evitar timezone bugs
        const loopDateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;

        let isFuture = loopDateConfig.getTime() > todayDate.getTime() && loopDateStr !== todayStr;
        let isPast = loopDateConfig.getTime() < todayDate.getTime() && loopDateStr !== todayStr;
        let hasReport = !!reportsMap[loopDateStr];

        const btnHtml = document.createElement('div');
        btnHtml.className = "p-2 rounded-lg cursor-pointer flex flex-col justify-center items-center gap-1 transition-colors";

        const spanDate = document.createElement('span');
        spanDate.className = "text-sm font-medium transition-colors";
        spanDate.textContent = i;
        if (loopDateStr === todayStr) spanDate.classList.add("font-extrabold");

        const spanDot = document.createElement('span');
        spanDot.className = "w-2 h-2 rounded-full transition-colors";

        if (hasReport) {
            btnHtml.classList.add("bg-[#f2f4f6]", "dark:bg-zinc-800");
            spanDot.classList.add("bg-secondary"); // Verde
            spanDate.classList.add("text-primary", "dark:text-white");
        } else if (isPast && !hasReport) {
            spanDot.classList.add("bg-error"); // Vermelho
            spanDate.classList.add("text-on-surface-variant", "dark:text-gray-400");
        } else if (loopDateStr === todayStr && !hasReport) {
            btnHtml.classList.add("bg-error-container", "dark:bg-red-900/30");
            spanDot.classList.add("bg-error");
            spanDate.classList.add("text-error", "dark:text-red-200");
        } else {
            spanDate.classList.add("text-on-surface-variant", "dark:text-gray-400");
        }

        if (!isFuture) btnHtml.classList.add("hover:bg-primary/5", "dark:hover:bg-white/5");
        if (isFuture) btnHtml.classList.add("opacity-30", "cursor-not-allowed");

        btnHtml.appendChild(spanDate);
        btnHtml.appendChild(spanDot);

        if (!isFuture && hasReport) {
            btnHtml.onclick = () => showHistoryDetail(reportsMap[loopDateStr]);
        } else if (!isFuture && !hasReport && loopDateStr === todayStr) {
            btnHtml.onclick = () => navigateTo('student-view'); // Ir preencher
        }

        grid.appendChild(btnHtml);
    }
}

function showHistoryDetail(report) {
    document.getElementById('history-detail').classList.remove('hidden-view');
    const dateObj = new Date(report.date + "T12:00:00");
    document.getElementById('hist-date-title').textContent = dateObj.toLocaleDateString('pt-BR');

    document.getElementById('hist-content').innerHTML = `
        <div class="mb-2"><strong>Como se sentiu:</strong> ${moodLabels[report.mood]} ${moodEmojis[report.mood]}</div>
        <div class="mb-2"><strong>O que aconteceu:</strong><br>${report.whatHappened}</div>
        ${report.learned ? `<div><strong>O que aprendeu:</strong><br>${report.learned}</div>` : ''}
        ${report.teacherComment ? `<div class="mt-4 p-3 bg-white dark:bg-zinc-950 border border-outline-variant/30 dark:border-zinc-800 rounded transition-colors"><strong>Comentário Professor:</strong><br>${report.teacherComment}</div>` : ''}
    `;

    // Scroll for mobile devices (simplificado)
    document.getElementById('history-detail').scrollIntoView({ behavior: "smooth", block: "start" });
}

// --- PROFESSOR: Dashboard ---
async function initializeTeacherHome(targetDateStr = null) {
    navigateTo('loading-view');
    const todayStr = targetDateStr || getTodayStr();
    currentTeacherDateStr = todayStr;

    // Sincroniza o valor do input tipo date
    document.getElementById('teacher-date-filter').value = todayStr;

    // Renderiza data baseada na string sem bug de UTC (quebra um dia antes)
    const dtParts = todayStr.split("-");
    const dtObj = new Date(dtParts[0], dtParts[1] - 1, dtParts[2]);
    document.getElementById('teacher-today-date').textContent = dtObj.toLocaleDateString('pt-BR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

    try {
        // Obter alunos da sala
        const qUsers = query(collection(db, "users"), where("role", "==", "aluno"), where("roomId", "==", currentRoomId));
        const usersSnap = await getDocs(qUsers);
        let allStudents = [];
        usersSnap.forEach(u => {
            const userData = u.data();
            if (userData.email !== 'elkaua1227@gmail.com' || userData.email !== 'rafael.adriano2801@gmail.com') allStudents.push(userData);
        });

        // Suporte para alunos legados (sem roomId) na sala TDS-25
        if (currentRoomId === 'room_tds_25') {
            const qLegacyUsers = query(collection(db, "users"), where("role", "==", "aluno"));
            const legacyUsersSnap = await getDocs(qLegacyUsers);
            legacyUsersSnap.forEach(u => {
                const userData = u.data();
                if (!userData.roomId && userData.email !== 'elkaua1227@gmail.com' || userData.email !== 'rafael.adriano2801@gmail.com') {
                    // Evita duplicatas se já estiver na lista (teoricamente não deveria estar)
                    if (!allStudents.find(s => s.uid === userData.uid)) {
                        allStudents.push(userData);
                    }
                }
            });
        }

        // Obter relatórios de hoje na sala
        let qRep = query(collection(db, "reports"), where("date", "==", todayStr), where("roomId", "==", currentRoomId));
        let repSnap = await getDocs(qRep);
        let todayReports = {};
        repSnap.forEach(r => {
            const data = r.data();
            todayReports[data.studentId] = { id: r.id, ...data };
        });


        // Suporte para relatos legados (sem roomId) na sala TDS-25
        if (currentRoomId === 'room_tds_25') {
            const qLegacy = query(collection(db, "reports"), where("date", "==", todayStr));
            const legacySnap = await getDocs(qLegacy);
            legacySnap.forEach(r => {
                const data = r.data();
                if (!data.roomId) {
                    todayReports[data.studentId] = { id: r.id, ...data };
                }
            });
        }




        let sentCount = 0;
        studentsList = allStudents.map(student => {
            const hasSent = !!todayReports[student.uid];
            if (hasSent) sentCount++;
            return {
                ...student,
                hasSent: hasSent,
                reportData: todayReports[student.uid] || null
            };
        });

        document.getElementById('teacher-counter-val').textContent = `${sentCount}/${studentsList.length}`;

        filterStudents('all'); // Initialize grid
        navigateTo('teacher-view');
    } catch (err) {
        console.error(err);
        alert("Erro ao carregar dados da turma.");
        navigateTo('login-view');
    }
}

function filterStudents(filterType) {
    // Resetar visibilidade das grids
    document.getElementById('students-grid').classList.remove('hidden-view');
    document.getElementById('anonymous-reports-view').classList.add('hidden-view');

    const tabsRow = ['tab-all', 'tab-done', 'tab-pending', 'tab-verified', 'tab-analytics', 'tab-admin', 'tab-anonymous'];
    tabsRow.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.className = "px-4 py-1.5 rounded-full text-xs font-bold transition-all text-on-surface-variant dark:text-gray-400 hover:bg-primary/5";
        }
    });

    const activeTab = document.getElementById(`tab-${filterType}`);
    if (activeTab) {
        activeTab.className = "px-4 py-1.5 rounded-full text-xs font-bold transition-all bg-primary text-white shadow-md shadow-primary/20";
    }

    const grid = document.getElementById('students-grid');
    grid.innerHTML = '';

    let displayed = studentsList;
    if (filterType === 'done') displayed = studentsList.filter(s => s.hasSent);
    if (filterType === 'pending') displayed = studentsList.filter(s => !s.hasSent);
    if (filterType === 'verified') displayed = studentsList.filter(s => s.hasSent && s.reportData && s.reportData.teacherComment);

    if (displayed.length === 0) {
        grid.innerHTML = `<div class="col-span-full py-8 text-center text-on-surface-variant">Nenhum aluno encontrado neste filtro.</div>`;
        return;
    }

    displayed.forEach(s => {
        const div = document.createElement('div');
        div.className = "bg-white dark:bg-zinc-900 p-5 rounded-[24px] shadow-[0_4px_20px_rgb(0,0,0,0.03)] dark:shadow-none border border-primary/5 dark:border-white/5 flex items-center gap-4 transition-all hover:translate-y-[-2px] border-transparent hover:shadow-[0_8px_25px_rgb(0,0,0,0.06)] dark:hover:border-white/20";

        let badgeColor = "bg-error";
        let badgeText = "Pendente";

        if (s.hasSent) {
            if (s.reportData && s.reportData.teacherComment) {
                badgeColor = "bg-blue-500";
                badgeText = "Verificado";
            } else {
                badgeColor = "bg-secondary";
                badgeText = "Enviado";
            }
        }

        div.innerHTML = `
            <img src="${s.photoURL || ''}" class="w-14 h-14 rounded-full border-2 border-[#f2f5f9] dark:border-zinc-800 shadow-inner" onerror="this.src='data:image/svg+xml;base64,...'">
            <div class="flex-1 overflow-hidden">
                <h4 class="font-bold text-primary dark:text-white truncate text-sm sm:text-base">${escapeHTML(s.name)}</h4>
                <div class="flex items-center gap-1.5 mt-1">
                    <span class="w-2.5 h-2.5 rounded-full ${badgeColor}"></span>
                    <span class="text-xs text-on-surface-variant dark:text-gray-400 font-bold">${badgeText}</span>
                </div>
            </div>
            ${s.hasSent ? `<button onclick="openStudentReport('${s.uid}', '${currentTeacherDateStr}')" class="p-3 text-primary dark:text-white hover:bg-[#f0f4f8] dark:hover:bg-zinc-800 rounded-full transition-colors active:scale-95"><span class="material-symbols-outlined">visibility</span></button>` : ''}
        `;
        grid.appendChild(div);
    });
}

async function openStudentReport(uid, dateStr) {
    const student = studentsList.find(s => s.uid === uid);
    if (!student || !student.reportData) return;

    const r = student.reportData;
    currentReportDetailId = r.id; // USA O ID REAL DO DOCUMENTO


    document.getElementById('detail-photo').src = student.photoURL;
    document.getElementById('detail-name').textContent = student.name;
    const dpObj = new Date(r.date + "T12:00:00");
    document.getElementById('detail-date').textContent = dpObj.toLocaleDateString("pt-BR", { day: '2-digit', month: 'long', year: 'numeric' });

    document.getElementById('detail-mood').textContent = moodEmojis[r.mood];
    document.getElementById('detail-what').textContent = r.whatHappened;

    if (r.learned) {
        document.getElementById('detail-learned-container').classList.remove('hidden-view');
        document.getElementById('detail-learned').textContent = r.learned;
    } else {
        document.getElementById('detail-learned-container').classList.add('hidden-view');
    }

    document.getElementById('detail-comment-input').value = r.teacherComment || '';
    navigateTo('report-detail-view');
}

// Salvar comentário
document.getElementById('btn-save-comment').addEventListener('click', async () => {
    if (!currentReportDetailId) return;
    const commentVal = document.getElementById('detail-comment-input').value.trim();

    const btn = document.getElementById('btn-save-comment');
    btn.disabled = true;
    btn.textContent = "Salvando...";

    try {
        await setDoc(doc(db, "reports", currentReportDetailId), {
            teacherComment: commentVal,
            updatedAt: new Date().toISOString()
        }, { merge: true }); // Apenas altera campos específicos

        // Atualiza cache em memória
        const uid = currentReportDetailId.split("_")[0];
        const student = studentsList.find(s => s.uid === uid);
        if (student && student.reportData) {
            student.reportData.teacherComment = commentVal;
        }

        alert("Comentário salvo com sucesso!");
        navigateTo('teacher-view');
    } catch (err) {
        console.error(err);
        alert("Erro ao salvar comentário.");
    } finally {
        btn.disabled = false;
        btn.textContent = "Salvar Comentário";
    }
});

// --- ADMIN: Adicionar Professor ---
document.getElementById('btn-admin-add-teacher').addEventListener('click', () => {
    document.getElementById('admin-input-email').value = '';
    document.getElementById('admin-modal').classList.remove('hidden-view');
});

document.getElementById('btn-admin-cancel').addEventListener('click', () => {
    document.getElementById('admin-modal').classList.add('hidden-view');
});

document.getElementById('btn-admin-save').addEventListener('click', async () => {
    const email = document.getElementById('admin-input-email').value.trim().toLowerCase();
    if (!email || !email.includes('@')) {
        alert("Digite um e-mail válido.");
        return;
    }

    const btn = document.getElementById('btn-admin-save');
    btn.disabled = true;
    btn.textContent = "Salvando...";

    try {
        await setDoc(doc(db, "admin_teachers", email), {
            addedBy: currentUser.email,
            addedAt: new Date().toISOString()
        });
        alert(`O e-mail ${email} agora tem acesso de professor! Na próxima vez que ele logar, irá direto pro painel do professor.`);
        document.getElementById('admin-modal').classList.add('hidden-view');
    } catch (err) {
        console.error(err);
        alert("Erro ao autorizar professor.");
    } finally {
        btn.disabled = false;
        btn.textContent = "Autorizar";
    }
});
// --- FILTRO DE DATA GERAL (PROFESSOR) ---
document.getElementById('teacher-date-filter').addEventListener('change', (e) => {
    const selectedDate = e.target.value;
    if (selectedDate) {
        initializeTeacherHome(selectedDate);
    }
});

document.getElementById('btn-go-history')?.addEventListener('click', () => {
    navigateTo('student-history-view');
});

// --- THEME TOGGLE ---
const btnThemeToggle = document.getElementById('btn-theme-toggle');
const rootHtml = document.documentElement;

// Initialize theme
if (localStorage.getItem('theme') === 'dark' || (!('theme' in localStorage) && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
    rootHtml.classList.add('dark');
} else {
    rootHtml.classList.remove('dark');
}

btnThemeToggle.addEventListener('click', () => {
    if (rootHtml.classList.contains('dark')) {
        rootHtml.classList.remove('dark');
        localStorage.setItem('theme', 'light');
    } else {
        rootHtml.classList.add('dark');
        localStorage.setItem('theme', 'dark');
    }
});

// --- DENÚNCIAS ANÔNIMAS ---
const anonymousModal = document.getElementById('anonymous-modal');
const anonymousContent = document.getElementById('anonymous-content');

document.getElementById('btn-open-anonymous')?.addEventListener('click', () => {
    anonymousModal.classList.remove('hidden-view');
    anonymousContent.value = '';
});

document.getElementById('btn-anonymous-cancel')?.addEventListener('click', () => {
    anonymousModal.classList.add('hidden-view');
});

document.getElementById('btn-anonymous-submit')?.addEventListener('click', async () => {
    const text = anonymousContent.value.trim();
    if (!text) return alert("Por favor, digite sua denúncia.");

    const btn = document.getElementById('btn-anonymous-submit');
    btn.disabled = true;
    btn.textContent = "Enviando...";

    try {
        await addDoc(collection(db, "anonymous_reports"), {
            content: text,
            senderName: currentUser.displayName || "Sem Nome",
            senderEmail: currentUser.email,
            timestamp: serverTimestamp(),
            roomId: currentRoomId
        });
        alert("Denúncia enviada com sucesso. Sua identidade está oculta");
        anonymousModal.classList.add('hidden-view');
    } catch (err) {
        console.error(err);
        alert("Erro ao enviar denúncia.");
    } finally {
        btn.disabled = false;
        btn.textContent = "Enviar Denúncia";
    }
});

// --- PROFESSOR: Visualizar Denúncias ---
window.showAnonymousReports = async function () {
    const tabsRow = ['tab-all', 'tab-done', 'tab-pending', 'tab-verified', 'tab-analytics', 'tab-admin', 'tab-anonymous'];
    tabsRow.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.className = "px-4 py-1.5 rounded-full text-xs font-bold transition-all text-on-surface-variant dark:text-gray-400 hover:bg-primary/5";
        }
    });
    document.getElementById('tab-anonymous').className = "px-4 py-1.5 rounded-full text-xs font-bold transition-all bg-error text-white shadow-md shadow-error/20";

    document.getElementById('students-grid').classList.add('hidden-view');
    document.getElementById('analytics-view').classList.add('hidden-view');
    document.getElementById('admin-view').classList.add('hidden-view');

    const view = document.getElementById('anonymous-reports-view');
    view.classList.remove('hidden-view');
    view.innerHTML = `<div class="col-span-full py-8 text-center text-on-surface-variant flex flex-col items-center gap-2">
        <span class="material-symbols-outlined animate-spin">autorenew</span> Carregando denúncias...
    </div>`;

    try {
        // Removido orderBy para evitar erro de índice (Index Error)
        const q = query(
            collection(db, "anonymous_reports"),
            where("roomId", "==", currentRoomId)
        );

        const snap = await getDocs(q);
        view.innerHTML = '';

        if (snap.empty) {
            view.innerHTML = `<div class="col-span-full py-12 text-center text-on-surface-variant font-medium">Nenhuma denúncia registrada até o momento.</div>`;
            return;
        }

        // Ordenação em memória para evitar necessidade de índice composto no Firebase
        const reports = [];
        snap.forEach(docSnap => reports.push({ id: docSnap.id, ...docSnap.data() }));
        reports.sort((a, b) => {
            const timeA = a.timestamp?.toMillis ? a.timestamp.toMillis() : 0;
            const timeB = b.timestamp?.toMillis ? b.timestamp.toMillis() : 0;
            return timeB - timeA;
        });

        reports.forEach(data => {
            const date = data.timestamp?.toDate ? data.timestamp.toDate().toLocaleString('pt-BR') : 'Agora pouco';

            const card = document.createElement('div');
            card.className = "bg-white dark:bg-zinc-900 p-6 rounded-[24px] shadow-sm border border-red-500/10 dark:border-red-500/20 flex flex-col gap-3 transition-all hover:border-red-500/30 group";
            card.innerHTML = `
                <div class="flex justify-between items-start">
                    <div class="flex flex-col">
                        <div class="flex items-center gap-2 text-error font-bold text-sm">
                            <span class="material-symbols-outlined text-[18px]">gavel</span> Denúncia Anônima
                            <button onclick="toggleAnonymousSender(this)" class="w-6 h-6 flex items-center justify-center rounded-full bg-red-50 dark:bg-red-950/30 text-error hover:bg-red-100 transition-all ml-1 active:scale-90" title="Revelar/Ocultar Identidade">
                                <span class="material-symbols-outlined text-[16px]">add</span>
                            </button>
                            <span class="hidden text-[10px] text-blue-500 font-bold ml-1 animate-in fade-in slide-in-from-left-2 duration-300">
                                De: ${escapeHTML(data.senderName)} (${escapeHTML(data.senderEmail)})
                            </span>
                        </div>
                    </div>
                    <span class="text-[11px] font-bold text-on-surface-variant dark:text-gray-500 bg-[#f2f5f9] dark:bg-zinc-800 px-3 py-1 rounded-full">${date}</span>
                </div>
                <p class="text-on-surface dark:text-white text-sm leading-relaxed whitespace-pre-wrap">${escapeHTML(data.content)}</p>
                <div class="flex justify-end mt-2 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button onclick="deleteAnonymousReport('${data.id}')" class="text-xs font-bold text-error hover:underline flex items-center gap-1">
                        <span class="material-symbols-outlined text-[14px]">delete</span> Excluir
                    </button>
                </div>
            `;
            view.appendChild(card);
        });

    } catch (err) {
        console.error(err);
        view.innerHTML = `<div class="col-span-full py-12 text-center text-error font-bold">Erro ao carregar denúncias.</div>`;
    }
};

window.deleteAnonymousReport = async function (id) {
    if (!confirm("Tem certeza que deseja excluir esta denúncia? Esta ação não pode ser desfeita.")) return;
    try {
        await deleteDoc(doc(db, "anonymous_reports", id));
        showAnonymousReports(); // Refresh
    } catch (err) {
        console.error(err);
        alert("Erro ao excluir denúncia.");
    }
};

window.toggleAnonymousSender = function (btn) {
    const span = btn.nextElementSibling;
    const icon = btn.querySelector('.material-symbols-outlined');
    if (span.classList.contains('hidden')) {
        span.classList.remove('hidden');
        icon.textContent = 'remove';
        btn.classList.add('bg-red-500', 'text-white');
        btn.classList.remove('bg-red-50', 'text-error');
    } else {
        span.classList.add('hidden');
        icon.textContent = 'add';
        btn.classList.remove('bg-red-500', 'text-white');
        btn.classList.add('bg-red-50', 'text-error');
    }
};
// --- EXPORTAÇÃO (EXCEL / PDF) ---
const exportModal = document.getElementById('export-modal');

document.getElementById('btn-open-export')?.addEventListener('click', () => {
    exportModal.classList.remove('hidden-view');
    // Default: data selecionada atualmente no dashboard
    document.getElementById('export-date-start').value = currentTeacherDateStr;
    document.getElementById('export-date-end').value = currentTeacherDateStr;
});

document.getElementById('btn-export-cancel')?.addEventListener('click', () => {
    exportModal.classList.add('hidden-view');
});

async function fetchReportsInRange(start, end) {
    try {
        // Consulta simplificada para evitar necessidade de índice composto
        const q = query(
            collection(db, "reports"),
            where("roomId", "==", currentRoomId)
        );
        const snap = await getDocs(q);
        let reports = [];
        snap.forEach(docSnap => {
            const data = docSnap.data();
            // Filtragem manual em memória por data
            if (data.date >= start && data.date <= end) {
                reports.push(data);
            }
        });


        // Ordenação manual em memória por data (asc)
        reports.sort((a, b) => a.date.localeCompare(b.date));


        // Suporte para relatos legados na sala TDS-25
        if (currentRoomId === 'room_tds_25') {
            const qLegacy = query(collection(db, "reports"), where("date", ">=", start), where("date", "<=", end));
            const legacySnap = await getDocs(qLegacy);
            legacySnap.forEach(docSnap => {
                const data = docSnap.data();
                if (!data.roomId) {
                    reports.push(data);
                    setDoc(doc(db, "reports", docSnap.id), { roomId: 'room_tds_25' }, { merge: true });
                }
            });

        }
        return reports;
    } catch (err) {
        console.error("Erro ao buscar relatórios no intervalo:", err);
        alert("Erro ao buscar dados para exportação. Verifique se há índices configurados no Firebase.");
        return [];
    }
}

// Auxiliar para formatar data BR
function formatDateBR(dateStr) {
    const [y, m, d] = dateStr.split("-");
    return `${d}/${m}/${y}`;
}

document.getElementById('btn-export-excel')?.addEventListener('click', async () => {
    const start = document.getElementById('export-date-start').value;
    const end = document.getElementById('export-date-end').value;
    if (!start || !end) return alert("Selecione o intervalo de datas.");

    const btn = document.getElementById('btn-export-excel');
    btn.disabled = true;
    btn.textContent = "Buscando dados...";

    const reports = await fetchReportsInRange(start, end);
    if (reports.length === 0) {
        alert("Nenhum relatório encontrado neste período.");
        btn.disabled = false;
        btn.textContent = "Exportar para Excel";
        return;
    }

    // Preparar dados para o Excel
    const data = reports.map(r => ({
        "Data": formatDateBR(r.date),
        "Aluno": r.studentName,
        "Humor": moodLabels[r.mood] || r.mood,
        "O que aconteceu": r.whatHappened,
        "O que aprendeu": r.learned || "-",
        "Feedback Professor": r.teacherComment || "-"
    }));

    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Relatórios");

    // Auto-fit columns (ajuste simples)
    const wscols = [
        { wch: 12 }, { wch: 25 }, { wch: 12 }, { wch: 40 }, { wch: 30 }, { wch: 30 }
    ];
    worksheet['!cols'] = wscols;

    XLSX.writeFile(workbook, `Relatorio_Turma_${start}_a_${end}.xlsx`);

    btn.disabled = false;
    btn.innerHTML = `<span class="material-symbols-outlined">table_view</span> Exportar para Excel`;
    exportModal.classList.add('hidden-view');
});

document.getElementById('btn-export-pdf')?.addEventListener('click', async () => {
    const start = document.getElementById('export-date-start').value;
    const end = document.getElementById('export-date-end').value;
    if (!start || !end) return alert("Selecione o intervalo de datas.");

    const btn = document.getElementById('btn-export-pdf');
    btn.disabled = true;
    btn.textContent = "Gerando PDF...";

    const reports = await fetchReportsInRange(start, end);
    if (reports.length === 0) {
        alert("Nenhum relatório encontrado neste período.");
        btn.disabled = false;
        btn.textContent = "Exportar para PDF";
        return;
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('l', 'mm', 'a4'); // Paisagem para caber mais colunas

    // Cabeçalho
    doc.setFontSize(18);
    doc.setTextColor(26, 58, 92); // Cor primária
    doc.text("Relatório Diário de Turma", 14, 15);

    doc.setFontSize(11);
    doc.setTextColor(100);
    doc.text(`Período: ${formatDateBR(start)} até ${formatDateBR(end)}`, 14, 22);

    // Tabela
    const tableData = reports.map(r => [
        formatDateBR(r.date),
        r.studentName,
        moodLabels[r.mood] || r.mood,
        r.whatHappened,
        r.learned || "-",
        r.teacherComment || "-"
    ]);

    doc.autoTable({
        startY: 30,
        head: [['Data', 'Aluno', 'Humor', 'O que aconteceu', 'O que aprendeu', 'Feedback']],
        body: tableData,
        headStyles: { fillColor: [26, 58, 92], fontSize: 10 },
        styles: { fontSize: 9, overflow: 'linebreak' },
        columnStyles: {
            3: { cellWidth: 70 }, // O que aconteceu
            4: { cellWidth: 50 }, // O que aprendeu
            5: { cellWidth: 50 }  // Feedback
        }
    });

    doc.save(`Relatorio_Turma_${start}_a_${end}.pdf`);

    btn.disabled = false;
    btn.innerHTML = `<span class="material-symbols-outlined">picture_as_pdf</span> Exportar para PDF`;
    exportModal.classList.add('hidden-view');
});

// --- ANALYTICS (GRÁFICOS) ---
let chartToday = null;
let chartWeekly = null;

window.showAnalytics = async function () {
    // UI: Alternar Abas
    const tabsRow = ['tab-all', 'tab-done', 'tab-pending', 'tab-verified', 'tab-analytics', 'tab-anonymous', 'tab-admin'];
    tabsRow.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.className = "px-4 py-1.5 rounded-full text-xs font-bold transition-all text-on-surface-variant dark:text-gray-400 hover:bg-primary/5";
        }
    });
    document.getElementById('tab-analytics').className = "px-4 py-1.5 rounded-full text-xs font-bold transition-all bg-primary text-white shadow-md shadow-primary/20";

    document.getElementById('students-grid').classList.add('hidden-view');
    document.getElementById('anonymous-reports-view').classList.add('hidden-view');
    document.getElementById('admin-view').classList.add('hidden-view');
    document.getElementById('analytics-view').classList.remove('hidden-view');

    updateAnalytics();
};

async function updateAnalytics() {
    // 1. Termômetro de Humor (Hoje)
    const counts = { otimo: 0, bem: 0, mais_ou_menos: 0, ruim: 0 };
    studentsList.forEach(s => {
        if (s.hasSent && s.reportData) {
            counts[s.reportData.mood]++;
        }
    });

    const ctxToday = document.getElementById('chart-mood-today').getContext('2d');
    if (chartToday) chartToday.destroy();

    chartToday = new Chart(ctxToday, {
        type: 'doughnut',
        data: {
            labels: ['Ótimo', 'Bem', 'Médio', 'Ruim'],
            datasets: [{
                data: [counts.otimo, counts.bem, counts.mais_ou_menos, counts.ruim],
                backgroundColor: ['#4caf50', '#8bc34a', '#ffc107', '#e53935'],
                borderWidth: 0,
                hoverOffset: 10
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom' }
            },
            cutout: '70%'
        }
    });

    // 2. Engajamento e Clima Semanal (Últimos 7 dias) - Barras Empilhadas
    const dates = [];
    const dayNames = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const yStr = d.getFullYear();
        const mStr = String(d.getMonth() + 1).padStart(2, '0');
        const dStr = String(d.getDate()).padStart(2, '0');
        dates.push({
            str: `${yStr}-${mStr}-${dStr}`,
            label: `${dayNames[d.getDay()]} ${dStr}/${mStr}`
        });
    }

    // Buscar dados do intervalo
    const reports = await fetchReportsInRange(dates[0].str, dates[6].str);

    // Processar contagens por dia e humor
    const datasetOtimo = [];
    const datasetBem = [];
    const datasetMedio = [];
    const datasetRuim = [];

    dates.forEach(dateObj => {
        const dayReports = reports.filter(r => r.date === dateObj.str);
        datasetOtimo.push(dayReports.filter(r => r.mood === 'otimo').length);
        datasetBem.push(dayReports.filter(r => r.mood === 'bem').length);
        datasetMedio.push(dayReports.filter(r => r.mood === 'mais_ou_menos').length);
        datasetRuim.push(dayReports.filter(r => r.mood === 'ruim').length);
    });

    const ctxWeekly = document.getElementById('chart-mood-weekly').getContext('2d');
    if (chartWeekly) chartWeekly.destroy();

    chartWeekly = new Chart(ctxWeekly, {
        type: 'bar',
        data: {
            labels: dates.map(d => d.label),
            datasets: [
                { label: 'Ótimo', data: datasetOtimo, backgroundColor: '#4caf50' },
                { label: 'Bem', data: datasetBem, backgroundColor: '#8bc34a' },
                { label: 'Médio', data: datasetMedio, backgroundColor: '#ffc107' },
                { label: 'Ruim', data: datasetRuim, backgroundColor: '#e53935' }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom', labels: { boxWidth: 12, usePointStyle: true } },
                tooltip: { mode: 'index', intersect: false }
            },
            scales: {
                x: { stacked: true, grid: { display: false } },
                y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } }
            }
        }
    });
}


// Atualizar filterStudents para esconder analytics
const originalFilterStudents = window.filterStudents;
window.filterStudents = function (filterType) {
    const analyticsView = document.getElementById('analytics-view');
    if (analyticsView) analyticsView.classList.add('hidden-view');
    const adminView = document.getElementById('admin-view');
    if (adminView) adminView.classList.add('hidden-view');
    const anonymousView = document.getElementById('anonymous-reports-view');
    if (anonymousView) anonymousView.classList.add('hidden-view');

    originalFilterStudents(filterType);
};

// --- PAINEL ADMINISTRATIVO (MASTER) ---
let allUsersList = [];

window.showAdminPanel = async function () {
    // UI: Alternar Abas
    const tabsRow = ['tab-all', 'tab-done', 'tab-pending', 'tab-verified', 'tab-analytics', 'tab-admin', 'tab-anonymous'];
    tabsRow.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.className = "px-4 py-1.5 rounded-full text-xs font-bold transition-all text-on-surface-variant dark:text-gray-400 hover:bg-primary/5";
        }
    });
    document.getElementById('tab-admin').className = "px-4 py-1.5 rounded-full text-xs font-bold transition-all bg-primary text-white shadow-md shadow-primary/20";

    document.getElementById('students-grid').classList.add('hidden-view');
    document.getElementById('anonymous-reports-view').classList.add('hidden-view');
    document.getElementById('analytics-view').classList.add('hidden-view');
    document.getElementById('admin-view').classList.remove('hidden-view');

    switchAdminTab('users');
};

window.switchAdminTab = async function (tab) {
    const btnUsers = document.getElementById('admin-tab-users');
    const btnRooms = document.getElementById('admin-tab-rooms');
    const secUsers = document.getElementById('admin-section-users');
    const secRooms = document.getElementById('admin-section-rooms');

    if (tab === 'users') {
        btnUsers.className = "px-6 py-2 rounded-full bg-primary text-white font-bold text-sm shadow-lg shadow-primary/20 transition-all";
        btnRooms.className = "px-6 py-2 rounded-full bg-white dark:bg-zinc-900 text-on-surface-variant dark:text-gray-400 font-bold text-sm border border-primary/5 dark:border-white/10 hover:bg-primary/5 transition-all";
        secUsers.classList.remove('hidden');
        secRooms.classList.add('hidden');
        await fetchAllUsers();
    } else {
        btnRooms.className = "px-6 py-2 rounded-full bg-primary text-white font-bold text-sm shadow-lg shadow-primary/20 transition-all";
        btnUsers.className = "px-6 py-2 rounded-full bg-white dark:bg-zinc-900 text-on-surface-variant dark:text-gray-400 font-bold text-sm border border-primary/5 dark:border-white/10 hover:bg-primary/5 transition-all";
        secRooms.classList.remove('hidden');
        secUsers.classList.add('hidden');
        await fetchAllRooms();
    }
};

async function fetchAllRooms() {
    const tableBody = document.getElementById('admin-rooms-table-body');
    tableBody.innerHTML = '<tr><td colspan="5" class="p-12 text-center text-on-surface-variant animate-pulse font-medium">Carregando salas...</td></tr>';

    try {
        const q = query(collection(db, "rooms"), orderBy("createdAt", "desc"));
        const snap = await getDocs(q);
        const rooms = [];
        snap.forEach(doc => rooms.push(doc.data()));
        renderAdminRooms(rooms);
    } catch (err) {
        console.error(err);
        alert("Erro ao carregar salas.");
    }
}

function renderAdminRooms(rooms) {
    const tableBody = document.getElementById('admin-rooms-table-body');
    tableBody.innerHTML = '';

    if (rooms.length === 0) {
        tableBody.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-on-surface-variant">Nenhuma sala encontrada.</td></tr>';
        return;
    }

    rooms.forEach(r => {
        const tr = document.createElement('tr');
        tr.className = "border-b border-primary/5 dark:border-white/5 hover:bg-surface-container-low dark:hover:bg-zinc-800 transition-colors";
        const dateStr = r.createdAt ? new Date(r.createdAt).toLocaleDateString('pt-BR') : '-';

        tr.innerHTML = `
            <td class="p-4 font-bold text-primary dark:text-white">${escapeHTML(r.name)}</td>
            <td class="p-4 text-center font-mono font-black text-secondary">${escapeHTML(r.code)}</td>
            <td class="p-4 text-xs font-medium text-on-surface-variant dark:text-gray-400">${escapeHTML(r.teacherEmail || 'Sistema')}</td>
            <td class="p-4 text-xs">${dateStr}</td>
            <td class="p-4 text-center">
                <button onclick="deleteRoom('${r.id}', '${r.name}')" class="p-1.5 text-error hover:bg-red-50 rounded-lg transition-all" title="Excluir Sala">
                    <span class="material-symbols-outlined text-[20px]">delete</span>
                </button>
            </td>
        `;

        tableBody.appendChild(tr);
    });
}

window.deleteRoom = async function (roomId, name) {
    if (roomId === 'room_tds_25') return alert("Esta é a sala padrão e não pode ser excluída.");
    if (!confirm(`Deseja excluir a sala "${name}"? Isso não removerá os relatórios, mas impedirá novos acessos.`)) return;

    try {
        await deleteDoc(doc(db, "rooms", roomId));
        alert("Sala removida com sucesso!");
        fetchAllRooms();
    } catch (err) {
        console.error(err);
        alert("Erro ao excluir sala.");
    }
};

async function fetchAllUsers() {
    const loading = document.getElementById('admin-users-loading');
    const tableBody = document.getElementById('admin-users-table-body');

    loading.classList.remove('hidden');
    tableBody.innerHTML = '';

    try {
        const q = query(collection(db, "users"), orderBy("createdAt", "desc"));
        const snap = await getDocs(q);
        allUsersList = [];
        snap.forEach(doc => allUsersList.push(doc.data()));

        renderAdminUsers(allUsersList);
    } catch (err) {
        console.error(err);
        alert("Erro ao carregar usuários.");
    } finally {
        loading.classList.add('hidden');
    }
}

function renderAdminUsers(users) {
    const tableBody = document.getElementById('admin-users-table-body');
    tableBody.innerHTML = '';

    if (users.length === 0) {
        tableBody.innerHTML = `<tr><td colspan="5" class="p-8 text-center text-on-surface-variant">Nenhum usuário encontrado.</td></tr>`;
        return;
    }

    users.forEach(u => {
        const tr = document.createElement('tr');
        tr.className = "border-b border-primary/5 dark:border-white/5 hover:bg-surface-container-low dark:hover:bg-zinc-800 transition-colors";

        const isMaster = u.email === 'elkaua1227@gmail.com' || u.email === 'rafael.adriano2801@gmail.com';
        const dateStr = u.createdAt ? new Date(u.createdAt).toLocaleDateString('pt-BR') : '-';

        tr.innerHTML = `
            <td class="p-4">
                <div class="flex items-center gap-3">
                    <img src="${u.photoURL || ''}" class="w-8 h-8 rounded-full border border-primary/10">
                    <span class="font-bold">${escapeHTML(u.name)}</span>
                </div>
            </td>
            <td class="p-4 text-xs font-medium text-on-surface-variant dark:text-gray-400">${escapeHTML(u.email)}</td>
            <td class="p-4">
                <span class="px-2 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-widest ${u.role === 'professor' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}">
                    ${u.role}
                </span>
            </td>
            <td class="p-4 text-xs">${dateStr}</td>
            <td class="p-4">
                <div class="flex justify-center gap-2">
                    <button onclick="window.viewUserRooms('${u.uid}')" class="p-1.5 text-primary hover:bg-primary/5 rounded-lg transition-all" title="Ver Salas">
                        <span class="material-symbols-outlined text-[20px]">school</span>
                    </button>
                    ${!isMaster ? `
                        ${u.role === 'aluno' ?
                    `<button onclick="updateUserRole('${u.uid}', 'professor')" class="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-all" title="Promover a Professor"><span class="material-symbols-outlined text-[20px]">upgrade</span></button>` :
                    `<button onclick="updateUserRole('${u.uid}', 'aluno')" class="p-1.5 text-orange-600 hover:bg-orange-50 rounded-lg transition-all" title="Rebaixar a Aluno"><span class="material-symbols-outlined text-[20px]">vertical_align_bottom</span></button>`
                }
                        <button onclick="deleteUserAccount('${u.uid}', '${u.name}')" class="p-1.5 text-error hover:bg-red-50 rounded-lg transition-all" title="Excluir Usuário"><span class="material-symbols-outlined text-[20px]">delete</span></button>
                    ` : '<span class="text-[10px] text-on-surface-variant font-bold italic">Admin Master</span>'}
                </div>
            </td>
        `;
        tableBody.appendChild(tr);
    });
}

// Filtro de busca
document.getElementById('admin-user-search')?.addEventListener('input', (e) => {
    const term = e.target.value.toLowerCase();
    const filtered = allUsersList.filter(u =>
        u.name.toLowerCase().includes(term) ||
        u.email.toLowerCase().includes(term)
    );
    renderAdminUsers(filtered);
});

window.updateUserRole = async function (uid, newRole) {
    const msg = newRole === 'professor' ?
        "Deseja promover este aluno a Professor? Ele terá acesso a todos os relatórios da turma." :
        "Deseja rebaixar este professor a Aluno? Ele perderá o acesso ao painel da turma.";

    if (!confirm(msg)) return;

    try {
        await setDoc(doc(db, "users", uid), { role: newRole }, { merge: true });

        // Sincroniza com admin_teachers se for promoção
        if (newRole === 'professor') {
            const u = allUsersList.find(x => x.uid === uid);
            if (u) {
                await setDoc(doc(db, "admin_teachers", u.email.toLowerCase()), {
                    addedBy: currentUser.email,
                    addedAt: new Date().toISOString()
                });
            }
        } else {
            // Remove de admin_teachers se for rebaixamento
            const u = allUsersList.find(x => x.uid === uid);
            if (u) {
                await deleteDoc(doc(db, "admin_teachers", u.email.toLowerCase()));
            }
        }

        alert("Cargo atualizado com sucesso!");
        fetchAllUsers();
    } catch (err) {
        console.error(err);
        alert("Erro ao atualizar cargo.");
    }
};

window.deleteUserAccount = async function (uid, name) {
    if (!confirm(`TEM CERTEZA que deseja excluir o usuário ${name}? Esta ação não pode ser desfeita.`)) return;

    try {
        await deleteDoc(doc(db, "users", uid));
        alert("Usuário removido com sucesso!");
        fetchAllUsers();
    } catch (err) {
        console.error(err);
        alert("Erro ao excluir usuário.");
    }
};

window.viewUserRooms = async function (uid) {
    let user = allUsersList.find(u => u.uid === uid);

    // Fallback: se não estiver na lista (ex: após refresh parcial), busca no banco
    if (!user) {
        try {
            const userSnap = await getDoc(doc(db, "users", uid));
            if (userSnap.exists()) user = userSnap.data();
        } catch (e) { }
    }

    if (!user) return alert("Dados do usuário não encontrados.");

    const modal = document.getElementById('modal-user-rooms');

    const title = document.getElementById('user-rooms-title');
    const subtitle = document.getElementById('user-rooms-subtitle');
    const list = document.getElementById('user-rooms-list');

    modal.classList.remove('hidden-view');
    modal.classList.add('flex'); // Garante que o flex seja aplicado para centralizar
    title.textContent = `Salas de ${user.name.split(' ')[0]}`;

    subtitle.textContent = user.role === 'professor' ? "Salas que este professor gerencia" : "Salas que este aluno frequenta";
    list.innerHTML = '<div class="p-8 text-center animate-pulse">Carregando salas...</div>';


    try {
        let rooms = [];
        if (user.role === 'professor') {
            const q = query(collection(db, "rooms"), where("teacherId", "==", uid));
            const snap = await getDocs(q);
            snap.forEach(d => rooms.push(d.data()));
        } else {

            // Para alunos, pegamos os joinedRoomIds
            const userSnap = await getDoc(doc(db, "users", uid));
            const joinedIds = userSnap.data()?.joinedRoomIds || [];
            for (const rid of joinedIds) {
                const rSnap = await getDoc(doc(db, "rooms", rid));
                if (rSnap.exists()) rooms.push(rSnap.data());
            }
        }

        list.innerHTML = '';
        if (rooms.length === 0) {
            list.innerHTML = '<div class="p-8 text-center text-on-surface-variant font-medium">Nenhuma sala vinculada.</div>';
            return;
        }

        rooms.forEach(r => {
            const div = document.createElement('div');
            div.className = "flex items-center justify-between p-4 bg-[#f8fafc] dark:bg-zinc-950 rounded-2xl border border-primary/5 dark:border-white/5";
            div.innerHTML = `
                <div>
                    <h4 class="font-bold text-primary dark:text-white text-sm">${escapeHTML(r.name)}</h4>
                    <span class="text-[10px] font-black text-secondary tracking-widest uppercase">${escapeHTML(r.code)}</span>
                </div>
                <span class="material-symbols-outlined text-primary/20">chevron_right</span>
            `;
            list.appendChild(div);
        });

    } catch (err) {
        console.error(err);
        list.innerHTML = '<div class="p-8 text-center text-error font-bold">Erro ao carregar detalhes.</div>';
    }
};



// --- MURAL SOCIAL (V2) ---
let muralUnsubscribe = null;

async function switchMode(mode) {
    if (mode === 'mural') {
        navigateTo('mural-view');
        // Update Tabs UI
        updateTabUI('mural');
        initMural();
    } else {
        // Volta para a view de origem baseada no cargo
        const isTeacher = currentRoomData?.teacherId === currentUser.uid || currentRoomData?.assistants?.includes(currentUser.uid) || currentUser.email === 'elkaua1227@gmail.com' || currentUser.email === 'rafael.adriano2801@gmail.com';
        navigateTo(isTeacher ? 'teacher-view' : 'student-view');
        updateTabUI('diario');
        // Para o listener do mural para economizar recursos
        if (muralUnsubscribe) {
            muralUnsubscribe();
            muralUnsubscribe = null;
        }
    }
}

function updateTabUI(mode) {
    const tabs = [
        { id: 'nav-tab-diario', active: mode === 'diario' },
        { id: 'nav-tab-mural', active: mode === 'mural' }
    ];

    tabs.forEach(tab => {
        const el = document.getElementById(tab.id);
        if (el) {
            if (tab.active) {
                el.classList.add('border-b-2', 'border-primary', 'dark:border-white', 'text-primary', 'dark:text-white', 'font-bold');
                el.classList.remove('text-on-surface-variant', 'dark:text-gray-400', 'font-medium');
            } else {
                el.classList.remove('border-b-2', 'border-primary', 'dark:border-white', 'text-primary', 'dark:text-white', 'font-bold');
                el.classList.add('text-on-surface-variant', 'dark:text-gray-400', 'font-medium');
            }
        }
    });
}

async function initMural() {
    const isTeacher = currentRoomData?.teacherId === currentUser.uid || currentRoomData?.assistants?.includes(currentUser.uid) || currentUser.email === 'elkaua1227@gmail.com' || currentUser.email === 'rafael.adriano2801@gmail.com';
    const creatorContainer = document.getElementById('post-creator-container');

    if (isTeacher) {
        creatorContainer.classList.remove('hidden-view');
        document.getElementById('creator-avatar').src = currentUser.photoURL || '';
    } else {
        creatorContainer.classList.add('hidden-view');
    }

    // Configurar listener Real-time
    if (muralUnsubscribe) muralUnsubscribe();

    try {
        const q = query(
            collection(db, "posts"),
            where("roomId", "==", currentRoomId)
        );

        muralUnsubscribe = onSnapshot(q, (snapshot) => {
            const feed = document.getElementById('mural-feed');
            if (snapshot.empty) {
                feed.innerHTML = `
                    <div class="flex flex-col items-center justify-center py-20 text-on-surface-variant opacity-50">
                      <span class="material-symbols-outlined text-6xl mb-4">auto_awesome_motion</span>
                      <p class="font-medium">O mural ainda está vazio. Aguarde novidades!</p>
                    </div>`;
                return;
            }

            // Ordenação em memória para evitar erro de índice
            const posts = [];
            snapshot.forEach((doc) => {
                posts.push({ id: doc.id, ...doc.data() });
            });

            posts.sort((a, b) => {
                const timeA = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
                const timeB = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
                return timeB - timeA;
            });

            feed.innerHTML = '';
            posts.forEach((post) => {
                renderPost(post.id, post);
            });
        }, (error) => {
            console.error("Erro no Mural (Snapshot):", error);
        });
    } catch (err) {
        console.error("Erro ao inicializar Mural:", err);
    }
}

function renderPost(postId, data) {
    const feed = document.getElementById('mural-feed');
    const isLiked = data.likes?.includes(currentUser.uid);

    // Formatação de data segura
    let timeStr = "Agora pouco";
    if (data.createdAt) {
        const date = data.createdAt.toDate ? data.createdAt.toDate() : new Date(data.createdAt);
        timeStr = date.toLocaleDateString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    }

    const postDiv = document.createElement('div');
    postDiv.className = "post-card bg-white dark:bg-zinc-900 rounded-[32px] p-6 shadow-[0_8px_30px_rgb(0,0,0,0.03)] border border-primary/5 dark:border-white/5";

    const escapedContent = escapeHTML(data.content);

    // Media Attachment UI
    let mediaHtml = '';
    if (data.link) {
        const isYoutube = data.link.includes('youtube.com/watch') || data.link.includes('youtu.be/');
        if (isYoutube) {
            let vidId = '';
            if (data.link.includes('v=')) vidId = data.link.split('v=')[1].split('&')[0];
            else vidId = data.link.split('/').pop();

            mediaHtml = `
                <div class="mb-4 rounded-2xl overflow-hidden aspect-video bg-black">
                    <iframe class="w-full h-full" src="https://www.youtube.com/embed/${vidId}" frameborder="0" allowfullscreen></iframe>
                </div>`;
        } else {
            mediaHtml = `
                <a href="${data.link}" target="_blank" class="flex items-center gap-3 p-4 mb-4 bg-primary/5 dark:bg-white/5 rounded-2xl border border-primary/10 hover:bg-primary/10 transition-all group">
                    <div class="w-10 h-10 bg-primary/10 rounded-xl flex items-center justify-center group-hover:scale-110 transition-transform">
                        <span class="material-symbols-outlined text-primary">link</span>
                    </div>
                    <div class="flex-1 overflow-hidden">
                        <p class="text-xs font-black text-primary uppercase tracking-widest">Link Externo</p>
                        <p class="text-xs text-on-surface-variant truncate">${data.link}</p>
                    </div>
                    <span class="material-symbols-outlined text-primary/30">open_in_new</span>
                </a>`;
        }
    }

    postDiv.innerHTML = `
        <div class="flex items-center gap-3 mb-4">
            <img src="${data.authorPhoto || ''}" class="w-10 h-10 rounded-full border border-primary/10">
            <div>
                <h4 class="font-bold text-primary dark:text-white text-sm flex items-center gap-1">
                    ${escapeHTML(data.authorName)} 
                    <span class="material-symbols-outlined text-blue-500 text-[16px] fill-1">verified</span>
                </h4>
                <p class="text-[10px] text-on-surface-variant dark:text-gray-500 font-medium">${timeStr}</p>
            </div>
        </div>
        <p class="text-on-surface dark:text-gray-200 text-sm leading-relaxed mb-6 whitespace-pre-wrap">${escapedContent}</p>
        
        ${mediaHtml}

        <div class="flex items-center gap-6 pt-4 border-t border-primary/5 dark:border-white/5">
            <button onclick="toggleLike('${postId}', ${isLiked})" class="flex items-center gap-2 group transition-all">
                <span class="material-symbols-outlined text-xl ${isLiked ? 'text-red-500 fill-1 like-heart' : 'text-on-surface-variant group-hover:text-red-400'}">
                    favorite
                </span>
                <span class="text-xs font-bold ${isLiked ? 'text-red-500' : 'text-on-surface-variant'}">${data.likes?.length || 0}</span>
            </button>
            <button onclick="toggleComments('${postId}')" class="flex items-center gap-2 group transition-all text-on-surface-variant hover:text-primary">
                <span class="material-symbols-outlined text-xl group-hover:scale-110 transition-transform">chat_bubble</span>
                <span class="text-xs font-bold">Comentar</span>
            </button>
            <button onclick="openTutor('${postId}')" class="flex items-center gap-2 group transition-all text-primary/60 hover:text-primary bg-primary/5 px-4 py-1.5 rounded-full border border-primary/5">
                <span class="material-symbols-outlined text-xl group-hover:rotate-12 transition-transform">auto_fix</span>
                <span class="text-xs font-black uppercase tracking-widest">Tutor IA</span>
            </button>
            
            ${(currentUser.email === 'elkaua1227@gmail.com' || currentUser.email === 'rafael.adriano2801@gmail.com' || data.authorUid === currentUser.uid || currentRoomData?.teacherId === currentUser.uid) ? `
                <button onclick="deletePost('${postId}')" class="ml-auto text-on-surface-variant/30 hover:text-error transition-all" title="Excluir Postagem">
                    <span class="material-symbols-outlined text-xl">delete</span>
                </button>
            ` : ''}
        </div>

        <!-- Comments Section -->
        <div id="comments-${postId}" class="hidden-view mt-6 space-y-4">
            <div id="comment-list-${postId}" class="space-y-4 pt-4 border-t border-primary/5"></div>
            <div class="flex gap-3 pt-2">
                <img src="${currentUser.photoURL || ''}" class="w-8 h-8 rounded-full border border-primary/10">
                <div class="flex-1 relative">
                    <input type="text" id="input-comment-${postId}" 
                        class="w-full bg-primary/5 dark:bg-white/5 border-none rounded-xl py-2 px-4 text-xs dark:text-white outline-none focus:ring-2 focus:ring-primary/20" 
                        placeholder="Escreva um comentário..."
                        onkeypress="if(event.key==='Enter') addComment('${postId}')">
                    <button onclick="addComment('${postId}')" class="absolute right-2 top-1.5 text-primary hover:scale-110 transition-transform">
                        <span class="material-symbols-outlined text-xl">send</span>
                    </button>
                </div>
            </div>
        </div>
    `;
    feed.appendChild(postDiv);
}

async function handleCreatePost() {
    const input = document.getElementById('input-post-content');
    const linkInput = document.getElementById('input-post-link');
    const content = input.value.trim();
    const link = linkInput.value.trim();

    if (!content && !link) return;

    const btn = document.getElementById('btn-submit-post');
    btn.disabled = true;
    btn.textContent = "Postando...";

    try {
        await addDoc(collection(db, "posts"), {
            roomId: currentRoomId,
            authorId: currentUser.uid,
            authorName: currentUser.displayName,
            authorPhoto: currentUser.photoURL,
            content: content,
            link: link || null,
            createdAt: serverTimestamp(),
            likes: []
        });
        input.value = '';
        linkInput.value = '';
        document.getElementById('post-link-container').classList.add('hidden-view');
    } catch (err) {
        console.error(err);
        alert("Erro ao publicar no mural.");
    } finally {
        btn.disabled = false;
        btn.textContent = "Postar";
    }
}

async function toggleLike(postId, alreadyLiked) {
    const postRef = doc(db, "posts", postId);
    try {
        if (alreadyLiked) {
            await updateDoc(postRef, {
                likes: arrayRemove(currentUser.uid)
            });
        } else {
            await updateDoc(postRef, {
                likes: arrayUnion(currentUser.uid)
            });
        }
    } catch (err) {
        console.error("Erro ao curtir:", err);
    }
}

// Vincula evento via DOM para garantir persistência
document.addEventListener('click', (e) => {
    if (e.target.id === 'btn-submit-post') {
        handleCreatePost();
    }
});

window.deletePost = async function (postId) {
    if (!confirm("Deseja realmente excluir esta postagem? Esta ação não pode ser desfeita.")) return;

    try {
        await deleteDoc(doc(db, "posts", postId));
        // O onSnapshot cuidará de remover da UI automaticamente
    } catch (err) {
        console.error("Erro ao excluir post:", err);
        alert("Erro ao excluir a postagem.");
    }
};

// --- SISTEMA DE COMENTÁRIOS (REAL-TIME) ---
let commentUnsubscribes = {};

window.toggleComments = function (postId) {
    const container = document.getElementById(`comments-${postId}`);
    if (!container) return;
    const isHidden = container.classList.contains('hidden-view');

    if (isHidden) {
        container.classList.remove('hidden-view');
        loadComments(postId);
    } else {
        container.classList.add('hidden-view');
        if (commentUnsubscribes[postId]) {
            commentUnsubscribes[postId]();
            delete commentUnsubscribes[postId];
        }
    }
};

async function loadComments(postId) {
    const list = document.getElementById(`comment-list-${postId}`);
    if (!list) return;
    const q = query(collection(db, "posts", postId, "comments"), orderBy("createdAt", "asc"));

    commentUnsubscribes[postId] = onSnapshot(q, (snapshot) => {
        list.innerHTML = '';
        if (snapshot.empty) {
            list.innerHTML = '<p class="text-[10px] text-center text-on-surface-variant opacity-50 py-2">Nenhum comentário ainda. Seja o primeiro!</p>';
            return;
        }

        snapshot.forEach(doc => {
            const c = doc.data();
            const date = c.createdAt?.toDate ? c.createdAt.toDate() : new Date();
            const timeStr = date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

            const div = document.createElement('div');
            div.className = "flex gap-2 animate-fade-in";
            div.innerHTML = `
                <img src="${c.authorPhoto || ''}" class="w-6 h-6 rounded-full border border-primary/5">
                <div class="flex-1 bg-primary/5 dark:bg-white/5 p-3 rounded-2xl rounded-tl-none">
                    <div class="flex justify-between items-center mb-1">
                        <span class="text-[10px] font-bold text-primary dark:text-blue-400">${c.authorName}</span>
                        <span class="text-[8px] text-on-surface-variant opacity-50">${timeStr}</span>
                    </div>
                    <p class="text-[11px] text-on-surface-variant dark:text-gray-300 leading-tight">${escapeHTML(c.content)}</p>
                </div>
            `;
            list.appendChild(div);
        });
        list.scrollTop = list.scrollHeight;
    });
}

window.addComment = async function (postId) {
    const input = document.getElementById(`input-comment-${postId}`);
    const content = input.value.trim();
    if (!content) return;

    input.value = '';
    try {
        await addDoc(collection(db, "posts", postId, "comments"), {
            authorId: currentUser.uid,
            authorName: currentUser.displayName,
            authorPhoto: currentUser.photoURL,
            content: content,
            createdAt: serverTimestamp()
        });
    } catch (err) {
        console.error("Erro ao comentar:", err);
    }
};

// --- TUTOR SOCRÁTICO IA (OPENROUTER) ---
let currentTutorContext = "";
const OPENROUTER_API_KEY = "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"; // COLOQUE SUA CHAVE AQUI

window.openTutor = function (postId) {
    const drawer = document.getElementById('tutor-drawer');
    drawer.classList.remove('translate-x-full');

    // Capturar o conteúdo do post para servir de base
    const postElement = document.querySelector(`[onclick*="toggleComments('${postId}')"]`).closest('.post-card');
    const content = postElement.querySelector('p').innerText;
    currentTutorContext = content;

    // Resetar chat
    const messages = document.getElementById('tutor-messages');
    messages.innerHTML = `
        <div class="flex gap-3 animate-fade-in">
          <div class="w-8 h-8 bg-primary/10 rounded-full flex items-center justify-center">
            <span class="material-symbols-outlined text-primary text-sm">smart_toy</span>
          </div>
          <div class="flex-1 bg-primary/5 dark:bg-white/5 p-4 rounded-2xl rounded-tl-none border border-primary/5">
            <p class="text-xs text-on-surface-variant dark:text-gray-200 leading-relaxed">
              Olá! Estou pronto para te ajudar com o conteúdo sobre: <strong>"${content.substring(0, 30)}..."</strong>.
              <br><br>
              Lembre-se: não darei respostas prontas. Qual sua dúvida?
            </p>
          </div>
        </div>
    `;

    // Configurar atalhos de teclado (Enter para enviar)
    const input = document.getElementById('input-tutor-message');
    input.onkeydown = function (e) {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            sendMessageToTutor();
        }
    };
};

window.closeTutor = function () {
    document.getElementById('tutor-drawer').classList.add('translate-x-full');
};

window.sendMessageToTutor = async function () {
    const input = document.getElementById('input-tutor-message');
    const text = input.value.trim();
    if (!text) return;

    appendUserMessage(text);
    input.value = '';

    try {
        const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            headers: {
                "Authorization": "Bearer " + OPENROUTER_API_KEY,
                "Content-Type": "application/json",
                "HTTP-Referer": window.location.href, // Recomendado pelo OpenRouter
                "X-Title": "Classroom V2 - Social"   // Recomendado pelo OpenRouter
            },
            body: JSON.stringify({
                "model": "z-ai/glm-4.5-air:free",
                "messages": [
                    {
                        "role": "system",
                        "content": "Você é um tutor acadêmico socrático. O seu conhecimento é estritamente limitado ao material do professor fornecido abaixo. REGRAS: 1. Nunca dê a resposta direta. 2. Responda com pistas, perguntas de reflexão ou aponte partes do texto original. 3. Seja encorajador mas firme pedagogicamente. MATERIAL DO PROFESSOR: " + currentTutorContext
                    },
                    { "role": "user", "content": text }
                ]
            })
        });

        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.error?.message || "Erro na API");
        }

        const data = await response.json();
        const aiMessage = data.choices[0].message.content;
        appendAiMessage(aiMessage);
    } catch (err) {
        console.error("Erro detalhado:", err);
        appendAiMessage("Conexão interrompida. Verifique sua internet ou se há um firewall bloqueando o OpenRouter.");
    }
};

function appendUserMessage(text) {
    const messages = document.getElementById('tutor-messages');
    const div = document.createElement('div');
    div.className = "flex justify-end gap-3 animate-fade-in";
    div.innerHTML = `
        <div class="bg-primary text-white p-4 rounded-2xl rounded-tr-none text-xs max-w-[80%]">
            ${text}
        </div>
    `;
    messages.appendChild(div);
    messages.scrollTop = messages.scrollHeight;
}

function appendAiMessage(text) {
    const messages = document.getElementById('tutor-messages');
    const div = document.createElement('div');
    div.className = "flex gap-3 animate-fade-in";
    div.innerHTML = `
        <div class="w-8 h-8 bg-primary/10 rounded-full flex items-center justify-center">
            <span class="material-symbols-outlined text-primary text-sm">smart_toy</span>
        </div>
        <div class="flex-1 bg-primary/5 dark:bg-white/5 p-4 rounded-2xl rounded-tl-none border border-primary/5">
            <p class="text-xs text-on-surface-variant dark:text-gray-200 leading-relaxed">${text}</p>
        </div>
    `;
    messages.appendChild(div);
    messages.scrollTop = messages.scrollHeight;
}
