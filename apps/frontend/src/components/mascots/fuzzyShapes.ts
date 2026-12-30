import type { FuzzyMascotId } from '../../types/bot';
import type { MascotGeometry } from './clayShapes';

export const FUZZY_SHAPES: Record<FuzzyMascotId, MascotGeometry> = {
  'fuzzy-circle': {
    bodyPath:
      'M50 15C70.5 15 85 29.5 85 50C85 70.5 70.5 85 50 85C29.5 85 15 70.5 15 50C15 29.5 29.5 15 50 15Z',
    highlightPath:
      'M26 36C30 24 44 19 56 21C62 22 62 27 54 29C43 32 33 36 28 43C25 47 24 42 26 36Z',
    aoEllipse: { cx: 50, cy: 78, rx: 26, ry: 8, opacity: 0.32 },
    eyes: [
      { cx: 41.5, cy: 49, rx: 4.4, ry: 7.4, rotate: -3 },
      { cx: 58.5, cy: 49.5, rx: 4.4, ry: 7.4, rotate: 2 },
    ],
    shadowBase: { cx: 50, cy: 89, rx: 26, ry: 5 },
  },
  'fuzzy-square': {
    bodyPath:
      'M32 17H68C77 17 83 23 83 32V68C83 77 77 83 68 83H32C23 83 17 77 17 68V32C17 23 23 17 32 17Z',
    highlightPath:
      'M24 31C24 23 31 20 42 20H62C68 20 66 25 56 27C43 30 32 32 27 40C24 45 24 37 24 31Z',
    aoEllipse: { cx: 50, cy: 78, rx: 26, ry: 7, opacity: 0.3 },
    eyes: [
      { cx: 41.5, cy: 49.5, rx: 4.2, ry: 7.2, rotate: -2 },
      { cx: 58.5, cy: 49.5, rx: 4.2, ry: 7.2, rotate: 2 },
    ],
    shadowBase: { cx: 50, cy: 88, rx: 27, ry: 5 },
  },
  'fuzzy-diamond': {
    bodyPath:
      'M44.5 16.5C47.8 12.6 53.8 12.8 56.9 16.9L83.2 44.5C86.6 48 86.5 53.6 83 57L56.5 83.2C53 86.7 47.2 86.6 43.8 83L17.2 56.5C13.7 53 13.7 47.2 17.2 43.6L44.5 16.5Z',
    highlightPath:
      'M26 39L45 20C49 16 53 18 52 23C50 29 38 35 30 42C25 46 22 43 26 39Z',
    aoEllipse: { cx: 50, cy: 78, rx: 18, ry: 7, opacity: 0.3 },
    eyes: [
      { cx: 41.5, cy: 48.5, rx: 4.2, ry: 7.2, rotate: 4 },
      { cx: 58.5, cy: 50, rx: 4.2, ry: 7.2, rotate: 4 },
    ],
    shadowBase: { cx: 50, cy: 90, rx: 20, ry: 4.5 },
  },
  'fuzzy-triangle': {
    bodyPath:
      'M42.8 18.8C46.2 13 54.4 13 57.8 18.8L83.2 63.2C86.6 69.2 82.4 76.8 75.5 76.8H25.2C18.2 76.8 14 69.2 17.4 63.2L42.8 18.8Z',
    highlightPath:
      'M42 26C46 19 52 19 54 25C56 32 45 40 34 52C28 58 24 54 29 45L42 26Z',
    aoEllipse: { cx: 50, cy: 73, rx: 29, ry: 7, opacity: 0.3 },
    eyes: [
      { cx: 42, cy: 52.5, rx: 4.1, ry: 7.1, rotate: -2 },
      { cx: 58, cy: 52.5, rx: 4.1, ry: 7.1, rotate: 2 },
    ],
    shadowBase: { cx: 50, cy: 84, rx: 30, ry: 5.5 },
  },
  'fuzzy-hexagon': {
    bodyPath:
      'M32 19H68C73 19 77.2 21.8 79.4 26.2L89 45C91 48.8 91 53.2 89 57L79.4 75.8C77.2 80.2 73 83 68 83H32C27 83 22.8 80.2 20.6 75.8L11 57C9 53.2 9 48.8 11 45L20.6 26.2C22.8 21.8 27 19 32 19Z',
    highlightPath:
      'M24 31C27 24 35 22 46 22H65C71 22 69 27 59 29C45 32 31 35 25 43C21 48 21 38 24 31Z',
    aoEllipse: { cx: 50, cy: 78, rx: 28, ry: 7, opacity: 0.3 },
    eyes: [
      { cx: 41.2, cy: 51, rx: 4.3, ry: 7.4, rotate: 0 },
      { cx: 58.8, cy: 51, rx: 4.3, ry: 7.4, rotate: 0 },
    ],
    shadowBase: { cx: 50, cy: 88.5, rx: 28, ry: 5 },
  },
  'fuzzy-pentagon': {
    bodyPath:
      'M44.2 15.5C47.6 13 52.4 13 55.8 15.5L83 35.8C86.2 38.2 87.6 42.3 86.4 46.2L76 76.5C74.7 80.4 71.1 83 67 83H33C28.9 83 25.3 80.4 24 76.5L13.6 46.2C12.4 42.3 13.8 38.2 17 35.8L44.2 15.5Z',
    highlightPath:
      'M25 36L45 20C50 16 55 18 54 24C52 31 39 36 28 45C22 49 20 40 25 36Z',
    aoEllipse: { cx: 50, cy: 78, rx: 25, ry: 7, opacity: 0.3 },
    eyes: [
      { cx: 42.5, cy: 50.5, rx: 4.1, ry: 7.1, rotate: -4 },
      { cx: 57.5, cy: 50.2, rx: 4.1, ry: 7.1, rotate: 3 },
    ],
    shadowBase: { cx: 50, cy: 88.5, rx: 25, ry: 5 },
  },
  'fuzzy-oval': {
    bodyPath:
      'M28 24C44 16 70 19 80 35C90 51 82 73 65 81C47 89 23 82 16 65C9 48 14 31 28 24Z',
    highlightPath:
      'M22 37C29 24 47 20 60 24C65 26 62 31 53 32C40 34 29 38 24 45C20 50 19 42 22 37Z',
    aoEllipse: { cx: 49, cy: 78, rx: 28, ry: 8, opacity: 0.32 },
    eyes: [
      { cx: 41.5, cy: 51, rx: 4.4, ry: 7.4, rotate: -8 },
      { cx: 58.2, cy: 48.8, rx: 4.4, ry: 7.4, rotate: -8 },
    ],
    shadowBase: { cx: 49, cy: 89, rx: 28, ry: 5 },
  },
  'fuzzy-capsule': {
    bodyPath:
      'M34 22C38.5 11.5 52.5 8 64.5 13C76.5 18 82.5 31.5 78 42.5L65.5 74.5C61 85.5 47 89.5 35 84.5C23 79.5 17 66 21.5 55L34 22Z',
    highlightPath:
      'M38 23C43 14 55 12 63 17C67 20 62 25 54 27C44 30 35 38 30 50C27 56 24 51 27 43L38 23Z',
    aoEllipse: { cx: 45, cy: 79, rx: 22, ry: 8, opacity: 0.32 },
    eyes: [
      { cx: 43, cy: 43.5, rx: 4.4, ry: 7.6, rotate: 12 },
      { cx: 59, cy: 48, rx: 4.4, ry: 7.6, rotate: 12 },
    ],
    shadowBase: { cx: 46, cy: 90, rx: 23, ry: 5 },
  },
  'fuzzy-cloud': {
    bodyPath:
      'M26 70C15 70 9 62.5 11 53.5C12.3 47.4 17.5 43.2 23.5 42.6C24.5 31.5 33.8 24 45.2 24.5C52.6 24.8 58.9 28.9 62.4 35C65.1 33.8 68.2 33.5 71.2 34.4C77.8 36.2 81.4 42.1 80.7 48.2C86.2 50 90 54.9 89.3 61.1C88.5 67.3 82.8 71.5 74.5 71.5C64.2 71.5 37.2 70 26 70Z',
    highlightPath:
      'M28 38C30 30.5 38 26.5 47 27.5C53 28.2 57.5 31 59.5 35.5C51 34 40 36 33 41C29.8 43.3 26.8 42.5 28 38Z',
    aoEllipse: { cx: 50, cy: 67, rx: 32, ry: 8, opacity: 0.32 },
    eyes: [
      { cx: 42.5, cy: 52, rx: 4.2, ry: 7.2, rotate: -6 },
      { cx: 57.5, cy: 49.5, rx: 4.2, ry: 7.2, rotate: -6 },
    ],
    shadowBase: { cx: 50, cy: 84, rx: 30, ry: 6 },
  },
};
