/**
 * Tipos de producto: el nombre en castellano de cada dominio de Mercado
 * Libre y su forma para una dirección (?tipo=).
 *
 * Sin imports del servidor: lo usan las páginas de categoría y el
 * comparador, que es un componente de cliente.
 */
import { stripDiacritics } from '@/lib/text';

/**
 * Nombre en castellano de cada tipo de producto de Mercado Libre. Un
 * dominio que no está acá se agrupa como 'Otros': es preferible a mostrar
 * "MLC-WIRELESS_ANTENNAS_AND_ADAPTERS" en un chip.
 *
 * Tienen que estar todos los dominios que el sitio acepta (la lista de
 * lib/categories): llegaron a faltar 33 de 85, y casi uno de cada cuatro
 * productos quedaba escondido en 'Otros' (hornos, campanas, racks de TV). Un
 * test lo revisa. Los nombres salen de cómo los vendedores titulan esos
 * productos.
 * Dos dominios pueden llevar el mismo nombre si para quien compra son lo
 * mismo (los teclados, las cámaras).
 */
const DOMAIN_LABELS: Record<string, string> = {
  // Audio
  'MLC-HEADPHONES': 'Audífonos',
  'MLC-SPEAKERS': 'Parlantes',
  'MLC-HOME_THEATERS': 'Home theater',
  'MLC-MICROPHONES': 'Micrófonos',
  'MLC-SMART_SPEAKERS': 'Parlantes inteligentes',
  'MLC-AM_FM_SW_RADIOS': 'Radios',
  // Celulares
  'MLC-CELLPHONES': 'Celulares',
  'MLC-TELEPHONES': 'Teléfonos fijos',
  'MLC-VEHICLE_CELLPHONE_AND_GPS_MOUNTS': 'Soportes para auto',
  // Computación
  'MLC-NOTEBOOKS': 'Notebooks',
  'MLC-COMPUTER_MONITORS': 'Monitores',
  'MLC-LAPTOP_KEYBOARDS': 'Teclados',
  'MLC-PC_KEYBOARDS': 'Teclados',
  'MLC-COMPUTER_MICE': 'Mouse',
  'MLC-3D_PRINTERS': 'Impresoras 3D',
  'MLC-3D_PRINTER_FILAMENTS': 'Filamentos 3D',
  'MLC-MEMORY_CARDS': 'Tarjetas de memoria',
  'MLC-TABLETS': 'Tablets',
  'MLC-HARD_DRIVES_AND_SSDS': 'Discos y SSD',
  'MLC-PENDRIVES': 'Pendrives',
  'MLC-ROUTERS_AND_WIRELESS_SYSTEMS': 'Routers',
  'MLC-PRINTERS': 'Impresoras',
  'MLC-PRINTER_INKS': 'Tintas',
  'MLC-WEBCAMS': 'Cámaras web',
  'MLC-RAM_MEMORY_MODULES': 'Memorias RAM',
  'MLC-USB_HUBS': 'Hubs USB',
  'MLC-STABILIZERS_AND_UPS': 'UPS y estabilizadores',
  'MLC-VIDEO_CAPTURE_DEVICES': 'Capturadoras de video',
  'MLC-DATA_CABLES_AND_ADAPTERS': 'Cables y adaptadores',
  'MLC-PC_THERMAL_COMPOUND_PASTES': 'Pasta térmica',
  'MLC-DESKTOP_COMPUTER_COOLERS_AND_FANS': 'Refrigeración para PC',
  'MLC-HARD_DRIVES_AND_SSDS_ENCLOSURES': 'Carcasas para discos',
  'MLC-NETWORK_CABLES': 'Cables de red',
  'MLC-NETWORK_SWITCHES': 'Switches de red',
  'MLC-NETWORK_CARDS': 'Tarjetas de red',
  'MLC-BAR_CODE_SCANNERS': 'Lectores de código de barras',
  // Electrónica
  'MLC-SMARTWATCHES': 'Smartwatch',
  'MLC-TELEVISIONS': 'Televisores',
  'MLC-MOBILE_DEVICE_CHARGERS': 'Cargadores',
  'MLC-WIRELESS_ANTENNAS_AND_ADAPTERS': 'Antenas y adaptadores',
  'MLC-STREAMING_MEDIA_DEVICES': 'Streaming',
  'MLC-PROJECTORS': 'Proyectores',
  'MLC-DRONES': 'Drones',
  'MLC-DIGITAL_CAMERAS': 'Cámaras',
  'MLC-VIDEO_CAMERAS': 'Cámaras',
  'MLC-SURVEILLANCE_CAMERAS': 'Cámaras de seguridad',
  'MLC-E_READERS': 'Lectores de e-books',
  'MLC-SMARTWATCH_AND_WATCH_BANDS': 'Correas',
  'MLC-SMARTWATCH_CHARGERS': 'Cargadores de smartwatch',
  'MLC-OBJECT_FINDERS': 'Localizadores',
  'MLC-AUDIO_AND_VIDEO_CABLES_AND_ADAPTERS': 'Cables de audio y video',
  'MLC-TV_AND_MONITOR_STANDS_AND_WALL_HANGERS': 'Soportes para TV',
  'MLC-TV_ANTENNAS': 'Antenas de TV',
  'MLC-TV_REMOTE_CONTROLS': 'Controles remotos',
  'MLC-WALKIE_TALKIES': 'Walkie talkies',
  'MLC-CELL_BATTERIES': 'Pilas',
  'MLC-BATTERY_AND_CELL_BATTERIES_CHARGERS': 'Cargadores de pilas',
  // Aros de luz y paneles LED.
  'MLC-CONTINUOUS_LIGHTING': 'Luces para foto y video',
  'MLC-CAMERA_TRIPODS': 'Trípodes',
  'MLC-DOORBELLS': 'Timbres',
  // Gaming
  'MLC-GAME_CONSOLES': 'Consolas',
  'MLC-GAMEPADS_AND_JOYSTICKS': 'Controles',
  'MLC-VIDEO_GAMES': 'Juegos',
  // Hogar
  'MLC-OFFICE_CHAIRS': 'Sillas',
  'MLC-HOME_OFFICE_DESKS': 'Escritorios',
  'MLC-LIGHT_BULBS': 'Ampolletas',
  'MLC-LED_STRIPS': 'Tiras LED',
  'MLC-TV_STORAGE_UNITS': 'Racks de TV',
  'MLC-EMERGENCY_LIGHTS': 'Luces de emergencia',
  'MLC-TABLE_AND_DESK_LAMPS': 'Lámparas de escritorio',
  // Electrodomésticos
  'MLC-MICROWAVES': 'Microondas',
  'MLC-REFRIGERATORS': 'Refrigeradores',
  'MLC-FREEZERS': 'Congeladores',
  'MLC-WASHING_MACHINES': 'Lavadoras',
  'MLC-VACUUM_AND_STEAM_CLEANERS': 'Aspiradoras',
  'MLC-ELECTRIC_JUGS': 'Hervidores',
  'MLC-AIR_FRYERS': 'Freidoras de aire',
  'MLC-FANS': 'Ventiladores',
  'MLC-ELECTRIC_HOME_HEATERS': 'Estufas',
  'MLC-OVENS': 'Hornos',
  'MLC-COOKTOPS': 'Encimeras',
  // Cocinas de piso, con horno.
  'MLC-RANGES': 'Cocinas',
  'MLC-KITCHEN_RANGE_HOODS': 'Campanas',
  'MLC-WATER_DISPENSERS': 'Dispensadores de agua',
  'MLC-WATER_HEATERS': 'Calefonts y termos',
  'MLC-HAIR_CLIPPERS_ELECTRIC_SHAVERS_AND_HAIR_TRIMMERS': 'Afeitadoras y cortapelos',
  'MLC-ELECTRIC_COFFEE_MAKERS': 'Cafeteras',
  'MLC-TOASTERS': 'Tostadores',
  'MLC-BLENDERS': 'Licuadoras',
  'MLC-HAND_BLENDERS': 'Batidoras de mano',
  'MLC-FOOD_PROCESSORS': 'Procesadores de alimentos',
  'MLC-ELECTRIC_POTS_SKILLETS_AND_RICE_COOKERS': 'Arroceras y ollas eléctricas',
  'MLC-IRONS': 'Planchas de ropa',
  'MLC-HAIR_DRYERS': 'Secadores de pelo',
  'MLC-HAIR_STRAIGHTENERS': 'Planchas de pelo',
  'MLC-ELECTRIC_TOOTHBRUSHES': 'Cepillos de dientes eléctricos',
  // Belleza (28-11-2026). Cada nombre es el título de su página por tipo
  // (/categoria/belleza/{tipo}): una vez indexada no se cambia. Los tipos
  // chicos van juntos para no armar páginas casi vacías.
  'MLC-PERFUMES': 'Perfumes',
  'MLC-LIPSTICKS': 'Labiales',
  'MLC-LIP_GLOSSES': 'Brillos labiales',
  'MLC-LIP_BALMS': 'Bálsamos labiales',
  'MLC-FOUNDATIONS': 'Bases de maquillaje',
  'MLC-MAKEUP': 'Maquillaje',
  'MLC-MAKEUP_KITS': 'Sets de maquillaje',
  'MLC-MASCARAS': 'Máscaras de pestañas',
  'MLC-EYESHADOWS': 'Sombras de ojos',
  'MLC-EYEBROW_SHADOWS': 'Cejas y pestañas',
  'MLC-EYEBROW_AND_EYELASH_TREATMENTS': 'Cejas y pestañas',
  'MLC-EYELASH_CURLERS': 'Accesorios de maquillaje',
  'MLC-MAKEUP_BRUSHES': 'Accesorios de maquillaje',
  'MLC-FACIAL_SKIN_CARE_PRODUCTS': 'Cuidado facial',
  'MLC-BODY_SKIN_CARE_PRODUCTS': 'Cuidado corporal',
  'MLC-SKIN_CARE_KITS': 'Sets de cuidado de la piel',
  'MLC-FACE_MASKS': 'Mascarillas faciales',
  'MLC-SUNSCREENS': 'Protectores solares',
  'MLC-AFTER_SUNS': 'After sun',
  'MLC-HAIR_SHAMPOOS_AND_CONDITIONERS': 'Shampoo y acondicionador',
  'MLC-HAIR_TREATMENTS': 'Tratamientos para el pelo',
  'MLC-HAIR_AND_FACE_DYES_AND_BLEACHES': 'Tinturas y decolorantes',
  'MLC-NAIL_POLISH': 'Esmaltes de uñas',
  'MLC-NAIL_POLISH_REMOVERS': 'Quitaesmaltes',
  'MLC-DEODORANTS': 'Desodorantes',
  'MLC-BEARD_KITS': 'Kits para barba',
};

export const OTHER_TYPE_LABEL = 'Otros';

export function domainLabel(domainId: string | null | undefined): string {
  return (domainId && DOMAIN_LABELS[domainId]) || OTHER_TYPE_LABEL;
}

/** 'Audífonos' → 'audifonos': lo que va en la dirección del tipo (/categoria/audio/audifonos). */
export function typeSlug(label: string): string {
  return stripDiacritics(label.toLowerCase())
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

const TYPE_SLUGS = new Set([...Object.values(DOMAIN_LABELS), OTHER_TYPE_LABEL].map(typeSlug));

/** ¿Es la dirección de algún tipo que el sitio conoce (aunque hoy no tenga productos)? */
export function isTypeSlug(slug: string): boolean {
  return TYPE_SLUGS.has(slug);
}
