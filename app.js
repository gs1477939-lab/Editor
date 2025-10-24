// A constante da duração do corte (60 segundos)
const SEGMENTO_TEMPO = 60;
const CORE_URL = 'https://unpkg.com/@ffmpeg/core-mt@0.12.7/dist/ffmpeg-core.js';
const ffmpeg = new FFmpeg();

// Referências dos elementos do HTML
const inputElement = document.getElementById('video-input');
const cutButton = document.getElementById('cut-button');
const progressArea = document.getElementById('progress-area');
const statusMessage = document.getElementById('status-message');
const progressBar = document.getElementById('progress-bar');
const downloadArea = document.getElementById('download-area');
const clipList = document.getElementById('clip-list');
const errorArea = document.getElementById('error-area');
const errorMessage = document.getElementById('error-message');

/**
 * Funções de UI
 */
function updateUI(status, message, progress = 0) {
    statusMessage.textContent = message;
    progressBar.value = progress;
    
    if (status === 'loading') {
        progressArea.classList.remove('hidden');
        downloadArea.classList.add('hidden');
        errorArea.classList.add('hidden');
    } else if (status === 'error') {
        errorArea.classList.remove('hidden');
        errorMessage.textContent = message;
        progressArea.classList.add('hidden');
    } else if (status === 'done') {
        progressArea.classList.add('hidden');
        downloadArea.classList.remove('hidden');
    }
}

/**
 * 1. Inicializa o FFmpeg.wasm
 */
async function loadFFmpeg() {
    updateUI('loading', 'Carregando motor de corte (FFmpeg.wasm)...');
    
    // Configura o log para ver o que o FFmpeg está fazendo
    ffmpeg.on('log', ({ message }) => {
        console.log(`[FFmpeg LOG] ${message}`);
    });
    
    // Configura a barra de progresso
    ffmpeg.on('progress', ({ job, progress }) => {
        if (job.includes('toSegment')) {
            const percent = Math.floor(progress * 100);
            updateUI('loading', `Processando: ${percent}%`, percent);
        }
    });

    try {
        // O toBlobURL é necessário para carregar o WASM Core no Web Worker
        const baseURL = CORE_URL.substring(0, CORE_URL.lastIndexOf('/'));
        await ffmpeg.load({
            coreURL: await toBlobURL(CORE_URL, 'text/javascript'),
            wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
            workerURL: await toBlobURL(`${baseURL}/ffmpeg-core.worker.js`, 'text/javascript'),
        });
        
        cutButton.disabled = false;
        updateUI('ready', 'Pronto! Selecione o vídeo e clique em "Iniciar Corte".', 100);
    } catch (e) {
        console.error(e);
        updateUI('error', `Falha ao carregar o FFmpeg. O navegador pode não suportar ou faltam as configurações COOP/COEP no servidor. Erro: ${e.message}`);
    }
}

/**
 * 2. Determina a duração do vídeo (via API do Navegador)
 */
function getVideoDuration(file) {
    return new Promise((resolve, reject) => {
        const videoElement = document.createElement('video');
        videoElement.preload = 'metadata';
        
        videoElement.onloadedmetadata = function() {
            window.URL.revokeObjectURL(videoElement.src);
            resolve(videoElement.duration);
        };
        
        videoElement.onerror = function() {
            reject(new Error("Não foi possível ler a duração do vídeo."));
        };

        videoElement.src = URL.createObjectURL(file);
    });
}


/**
 * 3. A Função de Corte Principal
 */
async function cutVideo() {
    const file = inputElement.files[0];
    if (!file) return;

    try {
        clipList.innerHTML = '';
        updateUI('loading', 'Lendo a duração do vídeo...');
        cutButton.disabled = true;
        
        const duration = await getVideoDuration(file);
        
        // --- 1. Calcular os comandos de corte ---
        const numClipes = Math.ceil(duration / SEGMENTO_TEMPO);
        const segmentTimes = [];
        
        for (let i = 0; i < numClipes - 1; i++) {
            segmentTimes.push((i + 1) * SEGMENTO_TEMPO);
        }
        
        // O comando de corte automático do FFmpeg.wasm
        // -i: input
        // -c copy: Copiar codec (corte rápido, sem re-encode. Corta em Keyframes!)
        // -f segment: Formato para segmentação
        // -segment_times: Lista de pontos de corte em segundos (Ex: 60, 120, 180...)
        // -reset_timestamps 1: Garante que cada clipe comece do tempo 0
        const segmentListString = segmentTimes.join(',');
        
        const outputFilename = 'clipe_%03d.mp4'; // clipe_001.mp4, clipe_002.mp4...
        
        const command = [
            '-i', 'input.mp4',
            '-c', 'copy',
            '-map', '0', // Mapeia todas as streams (vídeo, áudio, etc.)
            '-f', 'segment',
            '-segment_times', segmentListString,
            '-reset_timestamps', '1',
            outputFilename
        ];
        
        console.log("Comando a ser executado:", command.join(' '));


        // --- 2. Escrever o arquivo na memória do FFmpeg (FS) ---
        updateUI('loading', 'Carregando vídeo para a memória virtual...');
        const data = new Uint8Array(await file.arrayBuffer());
        await ffmpeg.writeFile('input.mp4', data);


        // --- 3. Executar o corte ---
        updateUI('loading', `Iniciando corte de ${numClipes} clipes. Isso pode levar alguns segundos...`);
        await ffmpeg.exec(command);
        
        
        // --- 4. Ler e disponibilizar os arquivos de saída ---
        for (let i = 0; i < numClipes; i++) {
            const clipName = `clipe_${String(i + 1).padStart(3, '0')}.mp4`;
            
            // Tenta ler o arquivo de saída
            const clipData = await ffmpeg.readFile(clipName);
            
            // Converte o resultado (Uint8Array) para um link de Blob para download
            const blob = new Blob([clipData], { type: 'video/mp4' });
            const url = URL.createObjectURL(blob);
            
            // Cria o link na área de download
            const link = document.createElement('a');
            link.href = url;
            link.download = `cortado_${SEGMENTO_TEMPO}s_${clipName}`;
            link.textContent = `⬇️ Baixar ${clipName}`;
            link.classList.add('download-link');
            clipList.appendChild(link);
        }
        
        updateUI('done');
        
    } catch (e) {
        console.error("Erro fatal no processo:", e);
        updateUI('error', `Erro ao processar o vídeo. Tente um arquivo menor ou verifique a compatibilidade do seu navegador. Detalhe: ${e.message}`);
    } finally {
        cutButton.disabled = false;
        // Limpa o FS do FFmpeg para evitar problemas de memória (Opcional)
        // await ffmpeg.rm('input.mp4'); 
    }
}

// 4. Listeners (Eventos)
inputElement.addEventListener('change', () => {
    cutButton.disabled = !inputElement.files.length;
    downloadArea.classList.add('hidden');
    errorArea.classList.add('hidden');
});

cutButton.addEventListener('click', cutVideo);

// Inicia o carregamento do FFmpeg
loadFFmpeg();

  
