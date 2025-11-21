import React, { useState, useRef, useEffect } from 'react';
import { 
  Upload, Save, FolderOpen, Trash2, Layers, ArrowUp, ArrowDown, 
  Scissors, RotateCw, Magnet, Image as ImageIcon, Download, Undo, 
  Redo, Copy, Clipboard as ClipboardIcon, MousePointer, X,
  Target, Ruler, Link, Circle, Check, Merge, Package, CopyPlus, BoxSelect
} from 'lucide-react';
import JSZip from 'jszip';

// --- Tipos ---
interface Crop {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface Anchor {
  x: number; // percentage 0-100
  y: number; // percentage 0-100
}

interface Element {
  id: number;
  libraryId?: number; // Link back to library item
  type: string;
  src: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  crop: Crop;
  anchors: Anchor[];
}

interface LibraryItem {
  id: number;
  src: string;
  anchors: Anchor[];
  defaultWidth?: number;
  defaultHeight?: number;
}

interface PageFormat {
  name: string;
  width: number;
  height: number;
}

interface CustomSize {
  width: number;
  height: number;
}

interface SnapLines {
  x: number | null;
  y: number | null;
}

interface DragState {
  type: 'move' | 'resize' | 'rotate' | 'canvas' | 'selection_box';
  handle: string | null;
  startX: number;
  startY: number;
  // We store the initial state of ALL selected elements for group moving
  initialElementsMap: Record<number, { x: number, y: number, width: number, height: number, rotation: number }>;
  primaryId: number | null; // The specific element being clicked
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// --- Configuración ---
const PAGE_FORMATS: Record<string, PageFormat> = {
  a4: { name: 'A4', width: 794, height: 1123 }, 
  letter: { name: 'Carta', width: 816, height: 1056 },
  instagram_sq: { name: 'Post Cuadrado', width: 1080, height: 1080 },
  instagram_story: { name: 'Historia', width: 1080, height: 1920 },
  presentation: { name: 'Slide 16:9', width: 1280, height: 720 },
  custom: { name: 'Personalizado', width: 1000, height: 600 },
};

const SNAP_THRESHOLD = 10;
const ROTATION_SNAP_THRESHOLD = 5;
const EXPORT_PADDING = 50; 
const AUTOSAVE_KEY = 'skemaker_autosave_v2';

// --- Helper Math for Anchors ---
const getAnchorWorldPosition = (el: Element, anchor: Anchor) => {
  // Center of element
  const cx = el.x + el.width / 2;
  const cy = el.y + el.height / 2;

  // Offset of anchor from center (unrotated)
  // anchor.x/y are percentages (0-100)
  const dx = (el.width * (anchor.x / 100)) - (el.width / 2);
  const dy = (el.height * (anchor.y / 100)) - (el.height / 2);

  // Convert rotation to radians
  const rad = (el.rotation * Math.PI) / 180;

  // Rotate the offset vector
  const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ry = dx * Math.sin(rad) + dy * Math.cos(rad);

  return { x: cx + rx, y: cy + ry };
};

// --- Componente Principal ---
export default function App() {
  // --- Estado General ---
  const [activeTab, setActiveTab] = useState<string>('editor'); 
  const [isGalleryOpen, setIsGalleryOpen] = useState<boolean>(false); 
  
  // --- Estado del Documento ---
  const [formatKey, setFormatKey] = useState<string>('presentation'); 
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [customSize, setCustomSize] = useState<CustomSize>({ width: 1200, height: 600 });
  const [isInfiniteCanvas, setIsInfiniteCanvas] = useState<boolean>(true); // REQ: Default Infinite
  
  // --- Datos ---
  const [elements, setElements] = useState<Element[]>([]);
  const [library, setLibrary] = useState<LibraryItem[]>([]); 
  const [history, setHistory] = useState<Element[][]>([[]]);
  const [historyIndex, setHistoryIndex] = useState<number>(0);
  const [clipboard, setClipboard] = useState<Element[]>([]); 
  const [lastUsedWidth, setLastUsedWidth] = useState<number>(300); 
  
  // --- UI ---
  const [selectedIds, setSelectedIds] = useState<number[]>([]); 
  const [zoom, setZoom] = useState<number>(0.6);
  const [isMagnetOn, setIsMagnetOn] = useState<boolean>(true);
  const [snapLines, setSnapLines] = useState<SnapLines>({ x: null, y: null }); 
  const [isProcessingExport, setIsProcessingExport] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  
  // --- New Feature States ---
  const [connectMode, setConnectMode] = useState<boolean>(false);
  const [selectionMode, setSelectionMode] = useState<boolean>(false); // REQ: Rubber Band Mode
  const [selectionBox, setSelectionBox] = useState<{x: number, y: number, w: number, h: number} | null>(null);

  const [sourceAnchor, setSourceAnchor] = useState<{ elId: number; aIdx: number } | null>(null);
  const [anchorEditItem, setAnchorEditItem] = useState<LibraryItem | null>(null); 
  
  // --- Mouse ---
  const [dragState, setDragState] = useState<DragState | null>(null); 
  
  const canvasRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadInputRef = useRef<HTMLInputElement>(null);
  const anchorImgRef = useRef<HTMLImageElement>(null); 

  // --- Helper ---
  const isSelected = (id: number) => selectedIds.includes(id);

  // --- Auto Load & Save ---
  useEffect(() => {
    // Load on mount
    const saved = localStorage.getItem(AUTOSAVE_KEY);
    if (saved) {
        try {
            const data = JSON.parse(saved);
            loadProjectState(data);
            console.log("Autosave loaded");
        } catch (e) {
            console.error("Failed to load autosave", e);
        }
    }
  }, []);

  useEffect(() => {
    // Save on change (debounced 1s)
    const timer = setTimeout(() => {
        if (elements.length > 0 || library.length > 0) {
            const projectData = {
                version: 9,
                formatKey,
                orientation,
                customSize,
                isInfiniteCanvas,
                elements,
                library
            };
            try {
                localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(projectData));
            } catch (e) {
                console.warn("LocalStorage quota exceeded or error", e);
            }
        }
    }, 1000);
    return () => clearTimeout(timer);
  }, [elements, library, formatKey, orientation, customSize, isInfiniteCanvas]);


  // --- Historial ---
  const pushToHistory = (newElements: Element[]) => {
    const newHistory = history.slice(0, historyIndex + 1);
    newHistory.push(newElements);
    setHistory(newHistory);
    setHistoryIndex(newHistory.length - 1);
  };

  const updateElements = (newElementsOrFn: Element[] | ((prev: Element[]) => Element[])) => {
    let nextElements: Element[];
    if (typeof newElementsOrFn === 'function') {
      nextElements = newElementsOrFn(elements);
    } else {
      nextElements = newElementsOrFn;
    }
    setElements(nextElements);
    pushToHistory(nextElements);
  };

  const undo = () => {
    if (historyIndex > 0) {
      setHistoryIndex(prev => prev - 1);
      setElements(history[historyIndex - 1]);
    }
  };

  const redo = () => {
    if (historyIndex < history.length - 1) {
      setHistoryIndex(prev => prev + 1);
      setElements(history[historyIndex + 1]);
    }
  };

  // --- Atajos de Teclado ---
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      const isCtrl = e.ctrlKey || e.metaKey;
      
      if (isCtrl && e.key === 'z') { e.preventDefault(); undo(); }
      if (isCtrl && e.key === 'y') { e.preventDefault(); redo(); }
      
      if (isCtrl && e.key === 'c' && selectedIds.length > 0) { 
        e.preventDefault(); 
        const selectedEls = elements.filter(el => selectedIds.includes(el.id));
        if(selectedEls.length) setClipboard(selectedEls); 
      }

      // Shortcut for Manual Connection Tool: 'c' (no modifiers)
      if (!isCtrl && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'c') {
        setConnectMode(prev => !prev);
        setSelectionMode(false);
        setSourceAnchor(null);
      }

      // REQ: Shortcut for Rubber Band Selection: 's'
      if (!isCtrl && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        setSelectionMode(prev => !prev);
        setConnectMode(false);
        setSourceAnchor(null);
      }
      
      if (isCtrl && e.key === 'v' && clipboard.length > 0) {
        e.preventDefault();
        const newIds: number[] = [];
        const newItems = clipboard.map(clipItem => {
            const newId = Date.now() + Math.random();
            newIds.push(newId);
            return { 
              ...clipItem, 
              id: newId, 
              x: clipItem.x + 20, 
              y: clipItem.y + 20, 
              zIndex: elements.length + 1 + newIds.length
            };
        });
        updateElements(prev => [...prev, ...newItems]);
        setSelectedIds(newIds);
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.length > 0) { 
        e.preventDefault(); 
        updateElements(prev => prev.filter(el => !selectedIds.includes(el.id))); 
        setSelectedIds([]); 
      }

      if (e.key === 'Escape') {
        setSelectedIds([]);
        setConnectMode(false);
        setSelectionMode(false);
        setSourceAnchor(null);
        setSelectionBox(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [elements, selectedIds, clipboard, history, historyIndex]);

  // --- Dimensiones Canvas ---
  const getCanvasSize = () => {
    if (isInfiniteCanvas) return { width: 3000, height: 2000 };
    const base = formatKey === 'custom' ? customSize : PAGE_FORMATS[formatKey];
    if (formatKey === 'instagram_sq') return { width: base.width, height: base.height };
    return orientation === 'landscape' 
      ? { width: base.height, height: base.width } 
      : { width: base.width, height: base.height };
  };
  const canvasSize = getCanvasSize();

  // --- Carga Archivos ---
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const files = Array.from(e.target.files);
    if (files.length === 0) return;

    files.forEach(file => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        if (ev.target?.result) {
            setLibrary(prev => [...prev, { 
              id: Date.now() + Math.random(), 
              src: ev.target!.result as string,
              anchors: [] 
            }]);
            setIsGalleryOpen(true);
        }
      };
      reader.readAsDataURL(file as Blob);
    });
    e.target.value = '';
  };

  // --- Drag & Drop & Scale Memory ---
  const handleLibraryDragStart = (e: React.DragEvent, item: LibraryItem) => {
    e.dataTransfer.setData('libraryId', item.id.toString());
    e.dataTransfer.effectAllowed = 'copy';
  };

  const handleCanvasDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const libIdStr = e.dataTransfer.getData('libraryId');
    if (!libIdStr || !canvasRef.current) return;
    
    const libId = parseFloat(libIdStr);
    const item = library.find(i => i.id === libId);
    if (!item) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const dropX = (e.clientX - rect.left) / zoom;
    const dropY = (e.clientY - rect.top) / zoom;

    const img = new Image();
    img.src = item.src;
    img.onload = () => {
      const aspectRatio = img.naturalHeight / img.naturalWidth;
      
      // FEATURE: Scale Memory Logic
      let newWidth, newHeight;
      if (item.defaultWidth && item.defaultHeight) {
        newWidth = item.defaultWidth;
        newHeight = item.defaultHeight;
      } else {
        newWidth = lastUsedWidth;
        newHeight = newWidth * aspectRatio;
      }

      const newElement: Element = {
        id: Date.now(),
        libraryId: item.id,
        type: 'image',
        src: item.src,
        x: dropX - (newWidth / 2),
        y: dropY - (newHeight / 2),
        width: newWidth,
        height: newHeight,
        rotation: 0,
        zIndex: elements.length + 1,
        crop: { top: 0, right: 0, bottom: 0, left: 0 },
        anchors: [...item.anchors] // Inherit anchors
      };
      updateElements(prev => [...prev, newElement]);
      setSelectedIds([newElement.id]);
    };
  };

  // --- Feature: Save Scale ---
  const saveScaleToLibrary = () => {
    if (selectedIds.length !== 1) return;
    const el = elements.find(e => e.id === selectedIds[0]);
    if (!el || !el.libraryId) return;

    setLibrary(prev => prev.map(item => {
      if (item.id === el.libraryId) {
        return { ...item, defaultWidth: el.width, defaultHeight: el.height };
      }
      return item;
    }));
    alert("Escala guardada para este elemento en la galería.");
  };

  // --- Feature: Create Variant (New Item from Crop) ---
  const createVariantFromCrop = async () => {
    if (selectedIds.length !== 1) return;
    const el = elements.find(e => e.id === selectedIds[0]);
    if (!el) return;

    const img = new Image();
    img.src = el.src;
    await new Promise<void>(resolve => { if(img.complete) resolve(); else img.onload = () => resolve(); });

    const canvas = document.createElement('canvas');
    // Original dimensions
    const natW = img.naturalWidth;
    const natH = img.naturalHeight;

    // Crop percentages to pixels
    const cropTop = (el.crop.top / 100) * natH;
    const cropRight = (el.crop.right / 100) * natW;
    const cropBottom = (el.crop.bottom / 100) * natH;
    const cropLeft = (el.crop.left / 100) * natW;
    
    const visibleW = natW - cropLeft - cropRight;
    const visibleH = natH - cropTop - cropBottom;

    if (visibleW <= 0 || visibleH <= 0) {
        alert("El recorte es inválido (0px).");
        return;
    }

    canvas.width = visibleW;
    canvas.height = visibleH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Draw portion of original image to new canvas
    ctx.drawImage(img, cropLeft, cropTop, visibleW, visibleH, 0, 0, visibleW, visibleH);

    const newSrc = canvas.toDataURL('image/png');
    
    // Add to library
    setLibrary(prev => [...prev, { 
        id: Date.now() + Math.random(), 
        src: newSrc, 
        anchors: [] // Clear anchors for new shape
    }]);
    setIsGalleryOpen(true);
    alert("Nueva variante creada en la galería. Ahora puedes editar sus puntos de conexión.");
  };

  // --- Feature: Auto Connect (Multi Select) ---
  const handleAutoConnect = () => {
    if (selectedIds.length !== 2) return;

    const el1 = elements.find(e => e.id === selectedIds[0]);
    const el2 = elements.find(e => e.id === selectedIds[1]);
    
    if (!el1 || !el2) return;

    const anchors1 = el1.anchors.map(a => getAnchorWorldPosition(el1, a));
    const anchors2 = el2.anchors.map(a => getAnchorWorldPosition(el2, a));

    let minDistance = Infinity;
    let bestPair = { 
        sourceEl: el2, sourceAnchorPos: {x:0, y:0}, 
        targetEl: el1, targetAnchorPos: {x:0, y:0},
    };

    if (anchors1.length === 0 || anchors2.length === 0) {
       const cx1 = el1.x + el1.width/2;
       const cy1 = el1.y + el1.height/2;
       updateElements(prev => prev.map(el => {
         if (el.id === el2.id) {
            return { ...el, x: cx1 - el.width/2, y: cy1 - el.height/2 };
         }
         return el;
       }));
       return;
    }

    anchors2.forEach((pos2) => {
        anchors1.forEach((pos1) => {
            const dist = Math.sqrt(Math.pow(pos2.x - pos1.x, 2) + Math.pow(pos2.y - pos1.y, 2));
            if (dist < minDistance) {
                minDistance = dist;
                bestPair = {
                    sourceEl: el2,
                    sourceAnchorPos: pos2,
                    targetEl: el1,
                    targetAnchorPos: pos1,
                };
            }
        });
    });

    const dx = bestPair.targetAnchorPos.x - bestPair.sourceAnchorPos.x;
    const dy = bestPair.targetAnchorPos.y - bestPair.sourceAnchorPos.y;

    updateElements(prev => prev.map(el => {
        if (el.id === el2.id) {
            return { ...el, x: el.x + dx, y: el.y + dy };
        }
        return el;
    }));
  };

  // --- Feature: Manual Anchor Click ---
  const handleAnchorClick = (e: React.MouseEvent, elId: number, aIdx: number) => {
    e.stopPropagation();
    if (!connectMode) return;

    if (!sourceAnchor) {
      setSourceAnchor({ elId, aIdx });
    } else {
      if (sourceAnchor.elId === elId) return;

      const sourceEl = elements.find(el => el.id === sourceAnchor.elId);
      const targetEl = elements.find(el => el.id === elId);

      if (sourceEl && targetEl) {
        const sourcePt = sourceEl.anchors[sourceAnchor.aIdx];
        const targetPt = targetEl.anchors[aIdx];

        const targetWorldPos = getAnchorWorldPosition(targetEl, targetPt);
        const sourceWorldPos = getAnchorWorldPosition(sourceEl, sourcePt);

        const dx = targetWorldPos.x - sourceWorldPos.x;
        const dy = targetWorldPos.y - sourceWorldPos.y;

        const isSourceSelected = selectedIds.includes(sourceAnchor.elId);
        const idsToMove = isSourceSelected ? selectedIds : [sourceAnchor.elId];

        updateElements(prev => prev.map(el => {
          if (idsToMove.includes(el.id)) {
            return { ...el, x: el.x + dx, y: el.y + dy };
          }
          return el;
        }));
      }
      setSourceAnchor(null);
      setConnectMode(false);
    }
  };

  // --- Feature: Anchor Editor Modal ---
  const handleAnchorEditorClick = (e: React.MouseEvent) => {
    if (!anchorImgRef.current || !anchorEditItem) return;
    
    const rect = anchorImgRef.current.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;

    setLibrary(prev => prev.map(item => {
      if (item.id === anchorEditItem.id) {
        const newAnchors = [...item.anchors, { x, y }];
        setAnchorEditItem({ ...item, anchors: newAnchors });
        return { ...item, anchors: newAnchors };
      }
      return item;
    }));

    setElements(prev => prev.map(el => {
      if (el.libraryId === anchorEditItem.id) {
        return { ...el, anchors: [...el.anchors, { x, y }] };
      }
      return el;
    }));
  };

  const removeAnchor = (e: React.MouseEvent, idx: number) => {
    e.stopPropagation(); 
    if (!anchorEditItem) return;

    setLibrary(prev => prev.map(item => {
      if (item.id === anchorEditItem.id) {
        const newAnchors = item.anchors.filter((_, i) => i !== idx);
        setAnchorEditItem({ ...item, anchors: newAnchors });
        return { ...item, anchors: newAnchors };
      }
      return item;
    }));
    
    setElements(prev => prev.map(el => {
      if (el.libraryId === anchorEditItem.id) {
        return { ...el, anchors: el.anchors.filter((_, i) => i !== idx) };
      }
      return el;
    }));
  };

  // --- Exportar PNG ---
  const exportToPng = async () => {
    if (elements.length === 0) { alert("El lienzo está vacío."); return; }
    setIsProcessingExport(true);

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    elements.forEach(el => {
      const angle = (el.rotation * Math.PI) / 180;
      const cx = el.x + el.width / 2;
      const cy = el.y + el.height / 2;
      const corners = [
        {x: el.x, y: el.y},
        {x: el.x + el.width, y: el.y},
        {x: el.x + el.width, y: el.y + el.height},
        {x: el.x, y: el.y + el.height}
      ];
      corners.forEach(p => {
        const dx = p.x - cx;
        const dy = p.y - cy;
        const rx = cx + dx * Math.cos(angle) - dy * Math.sin(angle);
        const ry = cy + dx * Math.sin(angle) + dy * Math.cos(angle);
        if (rx < minX) minX = rx;
        if (rx > maxX) maxX = rx;
        if (ry < minY) minY = ry;
        if (ry > maxY) maxY = ry;
      });
    });

    const width = (maxX - minX) + (EXPORT_PADDING * 2);
    const height = (maxY - minY) + (EXPORT_PADDING * 2);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    
    ctx.translate(-minX + EXPORT_PADDING, -minY + EXPORT_PADDING);

    const sortedElements = [...elements].sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
    
    for (const el of sortedElements) {
      const img = new Image();
      img.src = el.src;
      await new Promise<void>(resolve => { if (img.complete) resolve(); else img.onload = () => resolve(); });
      
      ctx.save();
      ctx.translate(el.x + el.width / 2, el.y + el.height / 2);
      ctx.rotate((el.rotation * Math.PI) / 180);
      ctx.translate(-el.width / 2, -el.height / 2);
      
      const cropTop = (el.crop.top / 100) * el.height;
      const cropRight = (el.crop.right / 100) * el.width;
      const cropBottom = (el.crop.bottom / 100) * el.height;
      const cropLeft = (el.crop.left / 100) * el.width;
      const visibleWidth = el.width - cropLeft - cropRight;
      const visibleHeight = el.height - cropTop - cropBottom;

      ctx.beginPath();
      ctx.rect(cropLeft, cropTop, visibleWidth, visibleHeight);
      ctx.clip();
      
      ctx.drawImage(img, 0, 0, el.width, el.height);
      ctx.restore();
    }

    const link = document.createElement('a');
    link.download = `skemaker-esquema-${Date.now()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    setIsProcessingExport(false);
  };

  // --- Persistencia (ZIP & JSON) ---
  const saveSchema = async () => {
    setIsSaving(true);
    try {
        const zip = new JSZip();
        const imgFolder = zip.folder("images");
        
        const srcMap: Record<string, string> = {}; 
        let imgCounter = 0;

        const processSrc = (src: string): string => {
            if (!src || !src.startsWith('data:')) return src;
            if (srcMap[src]) return srcMap[src]; 
            const extension = src.split(';')[0].split('/')[1] || 'png';
            const base64Data = src.split(',')[1];
            const filename = `images/img_${Date.now()}_${imgCounter++}.${extension}`;
            if (imgFolder) {
                imgFolder.file(filename.replace('images/', ''), base64Data, {base64: true});
            }
            srcMap[src] = filename;
            return filename;
        };

        const newLibrary = library.map(item => ({ ...item, src: processSrc(item.src) }));
        const newElements = elements.map(el => ({ ...el, src: processSrc(el.src) }));

        const projectData = {
            version: 9,
            formatKey,
            orientation,
            customSize,
            isInfiniteCanvas,
            elements: newElements,
            library: newLibrary
        };

        zip.file("project.json", JSON.stringify(projectData));
        
        const content = await zip.generateAsync({type: "blob"});
        
        const url = URL.createObjectURL(content);
        const a = document.createElement('a');
        a.href = url;
        a.download = `skemaker-project-${new Date().toISOString().slice(0,10)}.zip`;
        a.click();
        URL.revokeObjectURL(url);

    } catch (err) {
        console.error(err);
        alert("Error al guardar el paquete ZIP.");
    } finally {
        setIsSaving(false);
    }
  };
  
  const loadSchema = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.name.endsWith('.json')) {
        const reader = new FileReader();
        reader.onload = (ev) => {
            try {
                const data = JSON.parse(ev.target!.result as string);
                loadProjectState(data);
            } catch (err) { alert("Error al leer archivo JSON."); }
        };
        reader.readAsText(file);
        e.target.value = '';
        return;
    }

    try {
        const zip = await JSZip.loadAsync(file);
        const projectFile = zip.file("project.json");
        if (!projectFile) throw new Error("No se encontró project.json en el archivo.");

        const jsonStr = await projectFile.async("string");
        const data = JSON.parse(jsonStr);
        const imageCache: Record<string, string> = {};

        const rehydrateSrc = async (src: string) => {
            if (!src || src.startsWith('data:') || src.startsWith('http')) return src;
            if (imageCache[src]) return imageCache[src];
            const fileInZip = zip.file(src);
            if (fileInZip) {
                const blob = await fileInZip.async("blob");
                return await new Promise<string>((resolve) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(reader.result as string);
                    reader.readAsDataURL(blob);
                });
            }
            return src;
        };

        if (data.library) {
            for (let i = 0; i < data.library.length; i++) {
                data.library[i].src = await rehydrateSrc(data.library[i].src);
                imageCache[data.library[i].src] = data.library[i].src;
            }
        }
        if (data.elements) {
            for (let i = 0; i < data.elements.length; i++) {
                data.elements[i].src = await rehydrateSrc(data.elements[i].src);
            }
        }
        loadProjectState(data);
    } catch (err) {
        console.error(err);
        alert("Error al abrir el archivo ZIP o formato inválido.");
    }
    e.target.value = '';
  };

  const loadProjectState = (data: any) => {
    setFormatKey(data.formatKey || 'a4');
    setOrientation(data.orientation || 'landscape');
    setIsInfiniteCanvas(data.isInfiniteCanvas !== undefined ? !!data.isInfiniteCanvas : true);
    if (data.customSize) setCustomSize(data.customSize);
    setElements(data.elements || []);
    setLibrary(data.library || []);
    setHistory([data.elements || []]);
    setHistoryIndex(0);
  };

  // --- Lógica Mouse ---
  const changeZIndex = (direction: 'up' | 'down') => {
    if (selectedIds.length === 0) return;
    const newElements = [...elements];
    const selectedId = selectedIds[0]; 
    const index = newElements.findIndex(el => el.id === selectedId);
    
    if (index === -1) return;
    if (direction === 'up' && index < newElements.length - 1) [newElements[index], newElements[index + 1]] = [newElements[index + 1], newElements[index]];
    else if (direction === 'down' && index > 0) [newElements[index], newElements[index - 1]] = [newElements[index - 1], newElements[index]];
    updateElements(newElements);
  };

  const handleMouseDown = (e: React.MouseEvent, type: DragState['type'], id?: number, handle: string | null = null) => {
    if (connectMode) return;
    e.stopPropagation();
    if(e.button !== 0) return;

    // FEATURE: Rubber Band Selection Logic
    if (selectionMode && type === 'canvas') {
        setSelectionBox({ x: e.clientX, y: e.clientY, w: 0, h: 0 });
        setDragState({
             type: 'selection_box',
             handle: null,
             startX: e.clientX,
             startY: e.clientY,
             initialElementsMap: {},
             primaryId: null
        });
        // Clear previous selection unless shift (omitted for simplicity, just overwrite)
        setSelectedIds([]);
        return;
    }

    // Handle Selection
    if (id) {
        if (e.ctrlKey || e.metaKey) {
            setSelectedIds(prev => prev.includes(id) ? prev.filter(pid => pid !== id) : [...prev, id]);
        } else {
            if (!selectedIds.includes(id)) {
                setSelectedIds([id]);
            }
        }
    } else if (type === 'canvas') {
        setSelectedIds([]);
    }

    const el = id ? elements.find(el => el.id === id) : null;
    if (!el && type !== 'canvas') return;

    const initialElementsMap: Record<number, any> = {};
    elements.forEach(element => {
        if (selectedIds.includes(element.id) || element.id === id) {
            initialElementsMap[element.id] = { 
                x: element.x, 
                y: element.y, 
                width: element.width, 
                height: element.height,
                rotation: element.rotation 
            };
        }
    });

    setDragState({ 
        type, 
        handle, 
        startX: e.clientX, 
        startY: e.clientY, 
        initialElementsMap,
        primaryId: id || null 
    });
  };

  const getSnapPosition = (currentRect: Rect, otherRects: Rect[]) => {
    let snapX = null; let snapY = null; let lineX = null; let lineY = null;
    const c = { l: currentRect.x, c: currentRect.x + currentRect.width/2, r: currentRect.x + currentRect.width, t: currentRect.y, m: currentRect.y + currentRect.height/2, b: currentRect.y + currentRect.height };
    for (let other of otherRects) {
      const o = { l: other.x, c: other.x + other.width/2, r: other.x + other.width, t: other.y, m: other.y + other.height/2, b: other.y + other.height };
      if (Math.abs(c.l - o.l) < SNAP_THRESHOLD) { snapX = o.l; lineX = o.l; }
      else if (Math.abs(c.r - o.r) < SNAP_THRESHOLD) { snapX = o.r - currentRect.width; lineX = o.r; }
      else if (Math.abs(c.c - o.c) < SNAP_THRESHOLD) { snapX = o.c - currentRect.width/2; lineX = o.c; }
      if (Math.abs(c.t - o.t) < SNAP_THRESHOLD) { snapY = o.t; lineY = o.t; }
      else if (Math.abs(c.b - o.b) < SNAP_THRESHOLD) { snapY = o.b - currentRect.height; lineY = o.b; }
      else if (Math.abs(c.m - o.m) < SNAP_THRESHOLD) { snapY = o.m - currentRect.height/2; lineY = o.m; }
    }
    return { x: snapX, y: snapY, lineX, lineY };
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!dragState) return;
      const { type, startX, startY, initialElementsMap, primaryId, handle } = dragState;
      const deltaX = (e.clientX - startX) / zoom;
      const deltaY = (e.clientY - startY) / zoom;

      if (type === 'selection_box') {
          // Update visual box
          const currentX = e.clientX;
          const currentY = e.clientY;
          const boxX = Math.min(startX, currentX);
          const boxY = Math.min(startY, currentY);
          const boxW = Math.abs(currentX - startX);
          const boxH = Math.abs(currentY - startY);
          setSelectionBox({ x: boxX, y: boxY, w: boxW, h: boxH });
          return;
      }

      if (type === 'move' && primaryId) {
        const startPrimary = initialElementsMap[primaryId];
        let newX = startPrimary.x + deltaX;
        let newY = startPrimary.y + deltaY;
        
        let lines: SnapLines = { x: null, y: null };
        if (isMagnetOn) {
          const others = elements
             .filter(el => !initialElementsMap[el.id]) 
             .map(el => ({ x: el.x, y: el.y, width: el.width, height: el.height }));
             
          const snap = getSnapPosition({ x: newX, y: newY, width: startPrimary.width, height: startPrimary.height }, others);
          
          if (snap.x !== null) { 
              const snapDeltaX = snap.x - startPrimary.x;
              newX = snap.x;
          }
          if (snap.y !== null) { newY = snap.y; lines.y = snap.lineY; }
          if (snap.x !== null) { lines.x = snap.lineX; }
        }
        setSnapLines(lines);

        const finalDeltaX = newX - startPrimary.x;
        const finalDeltaY = newY - startPrimary.y;

        setElements(prev => prev.map(el => {
            if (initialElementsMap[el.id]) {
                return {
                    ...el,
                    x: initialElementsMap[el.id].x + finalDeltaX,
                    y: initialElementsMap[el.id].y + finalDeltaY
                };
            }
            return el;
        }));

      } else if (type === 'resize' && primaryId && handle) {
        const startVal = initialElementsMap[primaryId];
        const ratio = startVal.width / startVal.height;

        let targetWidth = startVal.width;
        let targetHeight = startVal.height;
        
        if (['se', 'ne', 'e'].includes(handle)) {
             targetWidth = startVal.width + deltaX;
             targetWidth = Math.max(20, targetWidth);
             targetHeight = targetWidth / ratio;
        } else if (['sw', 'nw', 'w'].includes(handle)) {
             targetWidth = startVal.width - deltaX;
             targetWidth = Math.max(20, targetWidth);
             targetHeight = targetWidth / ratio;
        } else if (handle === 's') {
             targetHeight = startVal.height + deltaY;
             targetHeight = Math.max(20, targetHeight);
             targetWidth = targetHeight * ratio;
        } else if (handle === 'n') {
             targetHeight = startVal.height - deltaY;
             targetHeight = Math.max(20, targetHeight);
             targetWidth = targetHeight * ratio;
        }

        let newX = startVal.x;
        let newY = startVal.y;
        const dW = targetWidth - startVal.width;
        const dH = targetHeight - startVal.height;

        if (handle === 'se') {
             // Top-Left Fixed
        } else if (handle === 'sw') {
             newX = startVal.x - dW;
        } else if (handle === 'ne') {
             newY = startVal.y - dH;
        } else if (handle === 'nw') {
             newX = startVal.x - dW;
             newY = startVal.y - dH;
        } else if (handle === 'e') {
             newY = startVal.y - (dH / 2);
        } else if (handle === 'w') {
             newX = startVal.x - dW;
             newY = startVal.y - (dH / 2);
        } else if (handle === 's') {
             newX = startVal.x - (dW / 2);
        } else if (handle === 'n') {
             newY = startVal.y - dH;
             newX = startVal.x - (dW / 2);
        }

        setLastUsedWidth(targetWidth); 
        setElements(prev => prev.map(el => el.id === primaryId ? { ...el, width: targetWidth, height: targetHeight, x: newX, y: newY } : el));
      
      } else if (type === 'rotate' && primaryId) {
        const elDom = document.getElementById(`el-${primaryId}`);
        if(elDom) {
          const rect = elDom.getBoundingClientRect();
          const centerX = rect.left + rect.width/2;
          const centerY = rect.top + rect.height/2;
          let rotation = (Math.atan2(e.clientY - centerY, e.clientX - centerX) * (180 / Math.PI)) + 90;
          if (isMagnetOn) {
             const snaps = [0, 90, 180, 270, 360];
             for (let s of snaps) if (Math.abs(rotation - s) < ROTATION_SNAP_THRESHOLD || Math.abs(rotation - s + 360) < ROTATION_SNAP_THRESHOLD) rotation = s;
          }
          setElements(prev => prev.map(el => el.id === primaryId ? { ...el, rotation } : el));
        }
      }
    };
    const handleMouseUp = () => { 
        if (dragState) {
            if (dragState.type === 'selection_box' && selectionBox && canvasRef.current) {
                // Calculate Intersections
                const rect = canvasRef.current.getBoundingClientRect();
                
                // Convert Box to Canvas Space (relative to canvas container)
                const boxLeft = (selectionBox.x - rect.left) / zoom;
                const boxTop = (selectionBox.y - rect.top) / zoom;
                const boxRight = boxLeft + (selectionBox.w / zoom);
                const boxBottom = boxTop + (selectionBox.h / zoom);
                
                const newSelectedIds: number[] = [];
                
                elements.forEach(el => {
                    const elRight = el.x + el.width;
                    const elBottom = el.y + el.height;
                    
                    // Simple AABB collision detection
                    const isOverlapping = !(
                        boxRight < el.x || 
                        boxLeft > elRight || 
                        boxBottom < el.y || 
                        boxTop > elBottom
                    );
                    
                    if (isOverlapping) {
                        newSelectedIds.push(el.id);
                    }
                });
                setSelectedIds(newSelectedIds);
                setSelectionBox(null);
            } else {
                pushToHistory(elements); 
            }
            setDragState(null); 
            setSnapLines({ x: null, y: null }); 
        }
    };
    if (dragState) { window.addEventListener('mousemove', handleMouseMove); window.addEventListener('mouseup', handleMouseUp); }
    return () => { window.removeEventListener('mousemove', handleMouseMove); window.removeEventListener('mouseup', handleMouseUp); };
  }, [dragState, zoom, elements, isMagnetOn, selectionBox]);

  const selectedElement = selectedIds.length === 1 ? elements.find(el => el.id === selectedIds[0]) : null;
  const isMultiSelect = selectedIds.length > 1;

  return (
    <div className="flex flex-col h-screen w-full bg-gray-100 text-gray-800 select-none overflow-hidden font-sans">
      
      <input type="file" ref={fileInputRef} onChange={handleFileUpload} accept="image/png, image/jpeg" className="hidden" multiple />
      <input type="file" ref={loadInputRef} onChange={loadSchema} accept=".json, .zip, .skemaker" className="hidden" />

      {/* --- RIBBON --- */}
      <div className="bg-white shadow-sm z-30 flex flex-col flex-shrink-0">
        {/* HEADER: Solo Archivo y Editor */}
        <div className="flex items-center px-2 bg-indigo-700 text-white h-8 gap-4">
           <span className="font-bold italic px-2 tracking-tight flex items-center gap-1 text-sm"><Layers className="w-4 h-4"/> Skemaker</span>
           <div className="flex space-x-1 h-full pt-1">
              <button 
                onClick={() => setActiveTab('archivo')}
                className={`px-3 text-[11px] font-medium rounded-t-md transition-colors ${activeTab === 'archivo' ? 'bg-gray-100 text-gray-900' : 'hover:bg-indigo-600 text-indigo-100'}`}
              >
                Archivo
              </button>
              <button 
                onClick={() => setActiveTab('editor')}
                className={`px-3 text-[11px] font-bold rounded-t-md transition-colors ${activeTab === 'editor' ? 'bg-gray-100 text-gray-900' : 'hover:bg-indigo-600 text-indigo-100'}`}
              >
                Editor Completo
              </button>
           </div>
        </div>

        {/* CONTENIDO UNIFICADO */}
        <div className="h-22 bg-gray-100 border-b border-gray-300 flex items-center px-4 py-2 gap-3 overflow-x-auto scrollbar-thin scrollbar-thumb-gray-300">
          
          {activeTab === 'archivo' && (
            <div className="flex items-center gap-3 animate-in fade-in duration-200">
               <div className="flex flex-col items-center gap-0.5 cursor-pointer" onClick={saveSchema}>
                  <div className="p-1.5 hover:bg-gray-200 rounded">
                    {isSaving ? <div className="w-5 h-5 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin"/> : <Package className="w-5 h-5 text-indigo-600"/>}
                  </div>
                  <span className="text-[10px]">Guardar Todo (ZIP)</span>
               </div>
               <div className="flex flex-col items-center gap-0.5 cursor-pointer" onClick={() => loadInputRef.current?.click()}>
                  <div className="p-1.5 hover:bg-gray-200 rounded"><FolderOpen className="w-5 h-5 text-yellow-600"/></div>
                  <span className="text-[10px]">Abrir ZIP/JSON</span>
               </div>
               <div className="w-px h-10 bg-gray-300"></div>
               <div className="flex flex-col items-center gap-0.5 cursor-pointer" onClick={exportToPng}>
                  <div className="p-1.5 hover:bg-gray-200 rounded">
                    {isProcessingExport ? <div className="w-5 h-5 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin"/> : <Download className="w-5 h-5 text-green-600"/>}
                  </div>
                  <span className="text-[10px]">Exportar PNG</span>
               </div>
            </div>
          )}

          {activeTab === 'editor' && (
            <div className="flex items-center gap-4 animate-in fade-in duration-200 whitespace-nowrap">
              
              {/* GRUPO 1: Historial */}
              <div className="flex gap-0.5">
                 <div className="flex flex-col items-center cursor-pointer group" onClick={undo}>
                   <div className="p-1 group-hover:bg-gray-200 rounded"><Undo className="w-4 h-4 text-gray-600"/></div>
                   <span className="text-[9px]">Deshacer</span>
                 </div>
                 <div className="flex flex-col items-center cursor-pointer group" onClick={redo}>
                   <div className="p-1 group-hover:bg-gray-200 rounded"><Redo className="w-4 h-4 text-gray-600"/></div>
                   <span className="text-[9px]">Rehacer</span>
                 </div>
              </div>

              <div className="w-px h-10 bg-gray-300 mx-1"></div>

              {/* GRUPO 2: Edición */}
              <div className="flex gap-1">
                 <div className="flex flex-col items-center cursor-pointer group" onClick={() => { 
                    if(selectedIds.length > 0 && clipboard.length > 0) { 
                       const event = new KeyboardEvent("keydown", {key: "v", ctrlKey: true});
                       window.dispatchEvent(event);
                    } 
                 }}>
                    <div className="p-1.5 group-hover:bg-gray-200 rounded"><ClipboardIcon className="w-4 h-4 text-gray-600"/></div>
                    <span className="text-[10px]">Pegar</span>
                 </div>
                 <div className="flex flex-col gap-0.5 justify-center">
                    <button onClick={() => { if(selectedIds.length) { const els = elements.filter(e => selectedIds.includes(e.id)); setClipboard(els); } }} disabled={selectedIds.length === 0} className="flex items-center gap-1 px-1 hover:bg-gray-200 rounded disabled:opacity-30 text-[10px]"><Copy className="w-3 h-3"/> Copiar</button>
                    <button onClick={() => { if(selectedIds.length) { const els = elements.filter(e => selectedIds.includes(e.id)); setClipboard(els); updateElements(prev => prev.filter(el => !selectedIds.includes(el.id))); setSelectedIds([]); } }} disabled={selectedIds.length === 0} className="flex items-center gap-1 px-1 hover:bg-gray-200 rounded disabled:opacity-30 text-[10px]"><Scissors className="w-3 h-3"/> Cortar</button>
                 </div>
                 <div className="flex flex-col items-center cursor-pointer ml-1 group" onClick={() => { updateElements(prev => prev.filter(el => !selectedIds.includes(el.id))); setSelectedIds([]); }}>
                    <div className="p-1.5 group-hover:bg-red-100 text-red-600 rounded"><Trash2 className="w-4 h-4"/></div>
                    <span className="text-[10px]">Borrar</span>
                 </div>
                 <div className="flex flex-col items-center cursor-pointer group" onClick={() => setSelectedIds([])}>
                    <div className="p-1.5 group-hover:bg-gray-200 rounded"><MousePointer className="w-4 h-4 text-gray-600"/></div>
                    <span className="text-[10px]">Select</span>
                 </div>
              </div>

              <div className="w-px h-10 bg-gray-300 mx-1"></div>

              {/* GRUPO 3: Insertar */}
              <div className="flex gap-2">
                <div className="flex flex-col items-center cursor-pointer group" onClick={() => fileInputRef.current?.click()}>
                    <div className="p-1.5 group-hover:bg-gray-200 rounded bg-white border border-gray-300 shadow-sm"><Upload className="w-4 h-4 text-indigo-600"/></div>
                    <span className="text-[10px] mt-1">Subir</span>
                </div>
                <div className="flex flex-col items-center cursor-pointer group" onClick={() => setIsGalleryOpen(!isGalleryOpen)}>
                    <div className={`p-1.5 group-hover:bg-gray-200 rounded border border-gray-300 shadow-sm ${isGalleryOpen ? 'bg-indigo-100' : 'bg-white'}`}><ImageIcon className="w-4 h-4 text-purple-600"/></div>
                    <span className="text-[10px] mt-1">Galería</span>
                </div>
              </div>

              <div className="w-px h-10 bg-gray-300 mx-1"></div>

              {/* GRUPO 4: Lienzo */}
              <div className="flex gap-2 items-center">
                  <div className="flex flex-col items-center px-1">
                     <label className="flex flex-col items-center gap-0.5 cursor-pointer group">
                        <input type="checkbox" checked={isInfiniteCanvas} onChange={(e) => setIsInfiniteCanvas(e.target.checked)} className="rounded text-indigo-600 w-3 h-3"/>
                        <span className="text-[9px] text-gray-600 group-hover:text-indigo-600">Infinito</span>
                     </label>
                  </div>

                  {!isInfiniteCanvas && (
                    <div className="flex flex-col gap-0.5">
                       <select value={formatKey} onChange={(e) => setFormatKey(e.target.value)} className="text-[9px] border-gray-300 rounded p-0.5 border w-20">
                          {Object.entries(PAGE_FORMATS).map(([key, val]) => <option key={key} value={key}>{val.name}</option>)}
                       </select>
                       <div className="flex bg-white border rounded overflow-hidden">
                           <button onClick={() => setOrientation('portrait')} className={`px-1 py-0 text-[9px] flex-1 ${orientation==='portrait'?'bg-indigo-100 font-bold':''}`}>V</button>
                           <button onClick={() => setOrientation('landscape')} className={`px-1 py-0 text-[9px] flex-1 ${orientation==='landscape'?'bg-indigo-100 font-bold':''}`}>H</button>
                       </div>
                    </div>
                  )}
              </div>

              <div className="w-px h-10 bg-gray-300 mx-1"></div>

              {/* GRUPO 5: Vista & Herramientas */}
              <div className="flex items-center gap-2">
                 <div className="flex items-center gap-0.5 bg-white p-0.5 rounded border">
                     <button onClick={() => setZoom(z => Math.max(0.1, z - 0.1))} className="p-0.5 hover:bg-gray-100 text-[10px] w-4">-</button>
                     <span className="text-[9px] w-6 text-center">{Math.round(zoom * 100)}</span>
                     <button onClick={() => setZoom(z => Math.min(3, z + 0.1))} className="p-0.5 hover:bg-gray-100 text-[10px] w-4">+</button>
                 </div>
                 <div className="flex flex-col items-center cursor-pointer group" onClick={() => setIsMagnetOn(!isMagnetOn)}>
                    <div className={`p-1 rounded ${isMagnetOn ? 'bg-indigo-100 text-red-600' : 'group-hover:bg-gray-200 text-gray-400'}`}><Magnet className="w-4 h-4"/></div>
                 </div>
                 {/* Connect Mode (Manual) */}
                 <div className="flex flex-col items-center cursor-pointer group" onClick={() => { setConnectMode(!connectMode); setSelectionMode(false); setSourceAnchor(null); }}>
                    <div className={`p-1 rounded ${connectMode ? 'bg-blue-100 text-blue-600 ring-1 ring-blue-300' : 'group-hover:bg-gray-200 text-gray-400'}`} title="Modo Conexión Manual (Punto a Punto) [Atajo: C]">
                        <Link className="w-4 h-4"/>
                    </div>
                 </div>

                 {/* Selection Mode (Rubber Band) */}
                 <div className="flex flex-col items-center cursor-pointer group" onClick={() => { setSelectionMode(!selectionMode); setConnectMode(false); setSourceAnchor(null); }}>
                    <div className={`p-1 rounded ${selectionMode ? 'bg-purple-100 text-purple-600 ring-1 ring-purple-300' : 'group-hover:bg-gray-200 text-gray-400'}`} title="Selección de Área [Atajo: S]">
                        <BoxSelect className="w-4 h-4"/>
                    </div>
                 </div>
                 
                 {/* NEW: AUTO CONNECT BUTTON (Visible when 2 selected) */}
                 {selectedIds.length === 2 && (
                     <div className="flex flex-col items-center cursor-pointer group animate-in zoom-in" onClick={handleAutoConnect}>
                        <div className="p-1 rounded bg-green-100 text-green-700 ring-1 ring-green-400 hover:bg-green-200" title="Unir Automáticamente">
                            <Merge className="w-4 h-4"/>
                        </div>
                        <span className="text-[9px] font-bold text-green-700">Unir</span>
                     </div>
                 )}
              </div>

              {/* GRUPO 6: Propiedades Objeto Seleccionado */}
              {(selectedElement || isMultiSelect) && (
                <>
                  <div className="w-px h-10 bg-gray-300 mx-1"></div>
                  <div className="flex items-center gap-3 bg-indigo-50 h-full px-2 rounded-md border border-indigo-100 animate-in fade-in zoom-in-95 duration-200">
                     <div className="flex flex-col items-center">
                        <div className="flex gap-0.5">
                           <button onClick={() => changeZIndex('up')} className="p-0.5 hover:bg-white rounded" title="Traer adelante"><ArrowUp className="w-3 h-3"/></button>
                           <button onClick={() => changeZIndex('down')} className="p-0.5 hover:bg-white rounded" title="Enviar atrás"><ArrowDown className="w-3 h-3"/></button>
                        </div>
                        <span className="text-[9px] text-indigo-800">Orden</span>
                     </div>

                     {isMultiSelect ? (
                        <div className="px-2 text-[10px] font-medium text-indigo-800 italic">
                            {selectedIds.length} elementos seleccionados
                        </div>
                     ) : (
                         selectedElement && (
                            <>
                                <div className="w-px h-8 bg-indigo-200"></div>
                                
                                {selectedElement.libraryId && (
                                    <>
                                        <div className="flex flex-col items-center cursor-pointer group" onClick={saveScaleToLibrary}>
                                            <div className="p-1 hover:bg-white rounded text-indigo-600" title="Guardar Escala Actual como Defecto">
                                                <Ruler className="w-4 h-4"/>
                                            </div>
                                            <span className="text-[9px] text-indigo-800">Escala</span>
                                        </div>
                                        {/* NEW: CREATE VARIANT BUTTON */}
                                        <div className="flex flex-col items-center cursor-pointer group" onClick={createVariantFromCrop}>
                                            <div className="p-1 hover:bg-white rounded text-indigo-600" title="Crear Nuevo Objeto desde Recorte">
                                                <CopyPlus className="w-4 h-4"/>
                                            </div>
                                            <span className="text-[9px] text-indigo-800">Variante</span>
                                        </div>
                                        <div className="w-px h-8 bg-indigo-200"></div>
                                    </>
                                )}

                                <div className="flex flex-col gap-0.5 w-32">
                                    <span className="text-[9px] font-bold flex items-center gap-1 text-indigo-800"><Scissors className="w-3 h-3"/> Recortar</span>
                                    <div className="grid grid-cols-2 gap-1">
                                    {['top', 'right', 'bottom', 'left'].map(side => (
                                        <div key={side} className="flex items-center gap-1 bg-white/50 rounded px-1">
                                            <span className="text-[8px] text-gray-500 w-3 uppercase">{side[0]}</span>
                                            <input type="range" min="0" max="40" 
                                            value={selectedElement.crop[side as keyof Crop]} 
                                            title={`Cortar ${side}`}
                                            onMouseUp={() => pushToHistory(elements)}
                                            onChange={(e) => {
                                                const val = parseInt(e.target.value);
                                                setElements(prev => prev.map(el => el.id === selectedIds[0] ? { ...el, crop: { ...el.crop, [side]: val } } : el));
                                            }}
                                            className="h-1.5 bg-indigo-200 rounded-lg appearance-none cursor-pointer accent-indigo-600 flex-1" 
                                            />
                                        </div>
                                    ))}
                                    </div>
                                </div>
                                <div className="w-px h-8 bg-indigo-200"></div>
                                <div className="flex flex-col items-center">
                                    <input type="number" value={Math.round(selectedElement.rotation % 360)} onChange={(e) => {
                                        const rot = parseInt(e.target.value);
                                        setElements(prev => prev.map(el => el.id === selectedIds[0] ? { ...el, rotation: rot } : el));
                                    }} className="w-8 text-[10px] p-0.5 border rounded text-center mb-0.5 bg-white"/>
                                    <span className="text-[9px] text-indigo-800">Rotar</span>
                                </div>
                            </>
                         )
                     )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* --- ÁREA PRINCIPAL --- */}
      <div className="flex-1 flex overflow-hidden relative">
        
        <div 
          className={`flex-1 bg-gray-500 overflow-auto relative flex items-center justify-center p-10 ${connectMode ? 'cursor-crosshair' : ''} ${selectionMode ? 'cursor-crosshair' : ''}`}
          onMouseDown={(e) => handleMouseDown(e, 'canvas')}
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleCanvasDrop}
        >
            {/* Lienzo */}
            <div style={{ width: canvasSize.width * zoom, height: canvasSize.height * zoom, position: 'relative', flexShrink: 0 }}>
               <div 
                  ref={canvasRef}
                  className={`relative origin-top-left transition-shadow duration-300 ${isInfiniteCanvas ? 'bg-transparent' : 'bg-white shadow-2xl'}`}
                  style={{
                    width: canvasSize.width,
                    height: canvasSize.height,
                    transform: `scale(${zoom})`,
                    backgroundImage: 'radial-gradient(#e5e7eb 1px, transparent 1px)',
                    backgroundSize: '20px 20px',
                    backgroundColor: isInfiniteCanvas ? 'transparent' : 'white'
                  }}
                >
                  {elements.map((el) => {
                    const isSelected = selectedIds.includes(el.id);
                    const isPrimary = dragState?.primaryId === el.id;
                    
                    return (
                        <div
                        id={`el-${el.id}`}
                        key={el.id}
                        onMouseDown={(e) => handleMouseDown(e, 'move', el.id)}
                        className={`absolute group ${connectMode || selectionMode ? '' : 'cursor-move'} select-none ${isSelected ? 'z-50' : ''}`}
                        style={{
                            transform: `translate(${el.x}px, ${el.y}px) rotate(${el.rotation}deg)`,
                            width: el.width,
                            height: el.height,
                            zIndex: isSelected ? 9999 : el.zIndex || 1,
                        }}
                        >
                        <div className="w-full h-full relative">
                            <img 
                            src={el.src} 
                            className="w-full h-full object-fill pointer-events-none"
                            style={{ clipPath: `inset(${el.crop.top}% ${el.crop.right}% ${el.crop.bottom}% ${el.crop.left}%)` }}
                            />

                            {/* Render Anchors: Show if Connect Mode OR Selected */}
                            {(connectMode || isSelected) && el.anchors.map((anchor, idx) => (
                                <div 
                                    key={idx}
                                    onClick={(e) => handleAnchorClick(e, el.id, idx)}
                                    className={`absolute w-3 h-3 -ml-1.5 -mt-1.5 rounded-full border border-white cursor-pointer z-50 transition-transform hover:scale-150
                                    ${sourceAnchor && sourceAnchor.elId === el.id && sourceAnchor.aIdx === idx ? 'bg-blue-500 ring-2 ring-blue-300' : 'bg-red-500'}
                                    `}
                                    style={{ left: `${anchor.x}%`, top: `${anchor.y}%` }}
                                    title="Punto de Conexión"
                                />
                            ))}

                            {/* Selection Border & Controls (Only on single select or main item) */}
                            {isSelected && (
                                <div className={`absolute -inset-1 border-2 ${selectedIds.length > 1 ? 'border-indigo-400 border-dashed' : 'border-indigo-500'} pointer-events-none`}>
                                    {selectedIds.length === 1 && !connectMode && !selectionMode && (
                                        <>
                                            <div className="absolute -top-2 -left-2 w-4 h-4 bg-white border-2 border-indigo-500 rounded-full pointer-events-auto cursor-nw-resize" onMouseDown={(e) => handleMouseDown(e, 'resize', el.id, 'nw')} />
                                            <div className="absolute -top-2 -right-2 w-4 h-4 bg-white border-2 border-indigo-500 rounded-full pointer-events-auto cursor-ne-resize" onMouseDown={(e) => handleMouseDown(e, 'resize', el.id, 'ne')} />
                                            <div className="absolute -bottom-2 -left-2 w-4 h-4 bg-white border-2 border-indigo-500 rounded-full pointer-events-auto cursor-sw-resize" onMouseDown={(e) => handleMouseDown(e, 'resize', el.id, 'sw')} />
                                            <div className="absolute -bottom-2 -right-2 w-4 h-4 bg-white border-2 border-indigo-500 rounded-full pointer-events-auto cursor-se-resize" onMouseDown={(e) => handleMouseDown(e, 'resize', el.id, 'se')} />
                                            <div className={`absolute -top-8 left-1/2 -translate-x-1/2 w-6 h-6 ${el.rotation%90===0 && el.rotation!==0 ? 'bg-indigo-600':'bg-green-500'} text-white rounded-full flex items-center justify-center shadow pointer-events-auto cursor-grab`} onMouseDown={(e) => handleMouseDown(e, 'rotate', el.id)}>
                                                <RotateCw className="w-3 h-3" />
                                            </div>
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                        </div>
                    );
                  })}
                  {snapLines.x !== null && <div className="absolute top-0 bottom-0 w-px bg-red-500 z-[10000] pointer-events-none" style={{ left: snapLines.x }} />}
                  {snapLines.y !== null && <div className="absolute left-0 right-0 h-px bg-red-500 z-[10000] pointer-events-none" style={{ top: snapLines.y }} />}
               </div>
            </div>
        </div>

        {/* Selection Box Overlay */}
        {selectionBox && (
            <div 
                className="fixed pointer-events-none bg-blue-500/20 border border-blue-500 z-[9999]"
                style={{ 
                    left: selectionBox.x, 
                    top: selectionBox.y, 
                    width: selectionBox.w, 
                    height: selectionBox.h 
                }}
            />
        )}

        {/* PANEL LATERAL GALERIA */}
        {isGalleryOpen && (
          <div className="w-48 bg-white border-l border-gray-300 flex flex-col shadow-xl z-20 animate-in slide-in-from-right duration-300">
             <div className="flex justify-between items-center p-2 bg-gray-100 border-b">
                <h3 className="text-[10px] font-bold text-gray-700 uppercase">Galería</h3>
                <button onClick={() => setIsGalleryOpen(false)} className="text-gray-500 hover:text-red-500"><X className="w-3 h-3"/></button>
             </div>
             <div className="p-2 flex-1 overflow-hidden flex flex-col">
                 <button onClick={() => fileInputRef.current?.click()} className="w-full py-2 border-2 border-dashed border-gray-300 rounded text-gray-500 hover:border-indigo-500 hover:text-indigo-500 flex flex-col items-center text-[10px] font-medium mb-3">
                    <Upload className="w-4 h-4 mb-1"/> Subir PNG
                 </button>
                 <div className="grid grid-cols-2 gap-2 overflow-y-auto flex-1 content-start">
                    {library.map((item) => (
                      <div 
                        key={item.id} 
                        draggable 
                        onDragStart={(e) => handleLibraryDragStart(e, item)}
                        className="aspect-square bg-gray-50 border rounded p-1 cursor-grab hover:ring-2 ring-indigo-400 relative group"
                      >
                         <img src={item.src} className="w-full h-full object-contain" />
                         {/* Anchor Edit Button */}
                         <button 
                            onClick={(e) => { e.stopPropagation(); e.preventDefault(); setAnchorEditItem(item); }}
                            className="absolute bottom-1 right-1 p-1 bg-white rounded-full shadow text-gray-600 hover:text-blue-600 opacity-0 group-hover:opacity-100 transition-opacity"
                            title="Editar Puntos de Conexión"
                         >
                            <Target className="w-3 h-3"/>
                         </button>
                         {/* Scale Indicator */}
                         {item.defaultWidth && <div className="absolute top-1 right-1 w-2 h-2 bg-green-500 rounded-full" title="Escala guardada"></div>}
                      </div>
                    ))}
                 </div>
                 {library.length === 0 && <p className="text-[10px] text-gray-400 text-center mt-4">Vacío</p>}
             </div>
          </div>
        )}
      </div>

      {/* --- ANCHOR EDITOR MODAL --- */}
      {anchorEditItem && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-10 animate-in fade-in">
            <div className="bg-white rounded-lg shadow-2xl p-4 flex flex-col gap-4 max-h-full w-[90vw] max-w-4xl">
                <div className="flex justify-between items-center border-b pb-2">
                    <h3 className="font-bold text-gray-700 flex items-center gap-2"><Target className="w-4 h-4"/> Editor de Puntos de Conexión</h3>
                    <button onClick={() => setAnchorEditItem(null)}><X className="w-5 h-5 text-gray-500 hover:text-red-500"/></button>
                </div>
                <p className="text-xs text-gray-500">
                  Haz clic en la imagen o alrededor de ella (zona gris) para añadir puntos de conexión. 
                  Los puntos fuera de la imagen sirven para conectar con margen.
                </p>
                
                <div 
                    className="relative bg-gray-100 overflow-auto flex items-center justify-center border-2 border-dashed border-gray-300 cursor-crosshair p-24" 
                    style={{ minHeight: '400px', height: '60vh' }}
                    onClick={handleAnchorEditorClick}
                >
                     <div className="relative shadow-lg group" style={{ width: 'fit-content', height: 'fit-content' }}>
                        <img 
                           ref={anchorImgRef}
                           src={anchorEditItem.src} 
                           className="block max-w-full max-h-[50vh] object-contain select-none"
                           draggable={false}
                        />
                        {anchorEditItem.anchors.map((a, idx) => (
                           <div 
                               key={idx}
                               onClick={(e) => removeAnchor(e, idx)}
                               className="absolute w-4 h-4 bg-red-500 rounded-full -ml-2 -mt-2 border-2 border-white cursor-pointer hover:scale-125 transition-transform shadow-sm z-10"
                               style={{ left: `${a.x}%`, top: `${a.y}%` }}
                               title={`x: ${Math.round(a.x)}%, y: ${Math.round(a.y)}%`}
                               onContextMenu={(e) => { e.preventDefault(); removeAnchor(e, idx); }}
                           />
                        ))}
                        <div className="absolute inset-0 border border-blue-400/30 pointer-events-none"></div>
                     </div>
                </div>
                
                <div className="flex justify-end">
                    <button 
                        onClick={() => setAnchorEditItem(null)} 
                        className="px-4 py-2 bg-indigo-600 text-white rounded text-sm hover:bg-indigo-700"
                    >
                        Terminar
                    </button>
                </div>
            </div>
        </div>
      )}
      
      <div className="h-5 bg-indigo-700 text-white flex items-center px-2 text-[9px] justify-between flex-shrink-0">
          <span>{isInfiniteCanvas ? 'Lienzo Infinito' : `${PAGE_FORMATS[formatKey]?.name || 'Custom'} (${canvasSize.width}x${canvasSize.height})`}</span>
          <div className="flex gap-4">
             <span>Elem: {elements.length}</span>
             <span>Zoom: {Math.round(zoom*100)}%</span>
             {isMultiSelect && <span className="font-bold text-indigo-200">SELECCIÓN MÚLTIPLE ({selectedIds.length})</span>}
             {connectMode && <span className="font-bold text-yellow-300 animate-pulse">MODO CONEXIÓN ACTIVO</span>}
             {selectionMode && <span className="font-bold text-purple-300 animate-pulse">SELECCIÓN DE ÁREA ACTIVA</span>}
          </div>
      </div>
    </div>
  );
}