/** Remplaçant de l'aperçu du garage : refuse de se créer, l'écran garde alors sa moto dessinée. */
export class Showroom {
  static create(): Promise<never> {
    return Promise.reject(new Error('aperçu remplacé'));
  }
}
