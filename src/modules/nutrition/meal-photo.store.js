import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

/** Meal photos are saved as small JPEGs under a random name; the meal stores only the link. */
export const MEAL_PHOTO_URL_PREFIX = '/uploads/meal-photos/';
export const mealPhotoDir = () => path.resolve(process.env.MEAL_PHOTO_DIR || './uploads/meal-photos');

/** Saves a scanned meal photo and returns its link, or null when it cannot be saved (the scan still works without it). */
export async function saveMealPhoto(buffer) {
  try {
    const jpeg = await sharp(buffer).rotate().resize({ width: 900, withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
    const name = `${crypto.randomBytes(16).toString('hex')}.jpg`;
    await fs.mkdir(mealPhotoDir(), { recursive: true });
    await fs.writeFile(path.join(mealPhotoDir(), name), jpeg);
    return `${MEAL_PHOTO_URL_PREFIX}${name}`;
  } catch {
    return null;
  }
}
