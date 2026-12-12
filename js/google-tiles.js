// Google Maps Platform — Photorealistic 3D Tiles Engine for Three.js.
//
// Streams the full Google Earth 3D photogrammetry globe (textured 3D buildings,
// vertical rock faces, bridges, trees, and runways) directly into the simulator's
// floating-origin HDR world pipeline, while strictly protecting the user's free
// monthly quota:
//   - Instantiates TilesRenderer AT MOST ONCE per API key per tab (1 root request
//     covers up to 3 hours of unlimited tile streaming across the entire planet).
//   - Aligns 64-bit WGS84 ECEF tiles to the camera-centered local ENU frame every
//     frame using CPU Float64 modelViewMatrix cancellation for zero 32-bit jitter.
//   - Uses an embedded official NGA EGM96 global geoid undulation grid (3°×3°) plus
//     leaf-tile runway raycast lock (G* = G + err on geometricError <= 10 m) so
//     glider wheels, towplanes, and shadows sit flush on Google's 3D asphalt.
//   - Patches loaded glTF materials into the simulator's single-scattering
//     atmosphere, cloud-shadow, and alpha-channel volumetric cloud-depth pipeline.

import * as THREE from '../vendor/three.module.js';
import {
  TilesRenderer,
  GoogleCloudAuthPlugin,
  GLTFExtensionsPlugin,
  UnloadTilesPlugin,
  DRACOLoader,
} from '../vendor/tiles-3d.module.js';
import { atmoUniforms, ATMO_GLSL } from './atmo.js';
import { cloudUniforms, CLOUD_COVER_GLSL } from './clouds.js';
import {
  loadSavedGoogleSession,
  clearGoogleSessionCache,
  cachedGoogleTileFetch,
  worldCacheStats,
  GOOGLE_PROXY_TOKEN,
} from './world-cache.js';
export { GOOGLE_PROXY_TOKEN };

const DEG2RAD = Math.PI / 180;
const WGS84_A = 6378137.0;
const WGS84_E2 = 0.0066943799901413165;
const KEY_STORAGE = 'glider.googleMapsKey';
const CLEARED_SENTINEL = '__cleared__';

// Embedded official NASA/NGA EGM96 geoid undulation grid (61 lat x 120 lon, 3° spacing,
// quantized as round((N_meters + 110) * 1.25) in Uint8) for instant worldwide WGS84<->MSL alignment.
const EGM96_NLAT = 61, EGM96_NLON = 120;
const EGM96_B64 =
  'ZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVl' +
  'YmJiYmJiYmJiYWFiYmNjY2NjZGRlZWVlZWZmZmZmZmZmZ2hpamtra2tramlpaWprbG1ubm5ubm5ubm5ubm5vb3BwcXFxcXJzc3NzcnJxcXFwcG9vbm5ubWxsa2ppaWhnZmVkZGNjYmJiYWFhYWBgYGBgYGBgYWFi' +
  'UlFRUlJSUlJSUlJUVVZXV1hZWVpbXF1fYWNkZWZmZmZlZWZoamtramlrbW1tbnByc3NycnN0dXd3eHh4d3d3eHl6ent9gIGCgoGAgICBgYKBgYKCgX99fHp5d3VzcW9ubGpnZGJfXVxcW1paWlpaXF5fYF5aVlVV' +
  'S0pKSkpKSktKS0xNTk9QUVRWV1dYWlxdX2JjZmdpaWhoaGhpamttbWxramtsbnBxcXN1dnd4eXp7e3x9fn+AgYKDhYeJjI2Mi4yMjI2NjpCQj46Oj5CPjImIhYB8eXVyb2tmZGFeWlhWVFBPT05OS09RTEtMS0tL' +
  'Q0JDQ0NDQ0VHRkdJSklMUFJWWFhbXV1fX2BiZGhucXlubnBvcXJ0dHV1dnZ4d3d4eX9+f3+Bg4SFhYaIh4eKjI2PkZKUlJWUlJSVlZSVlpaUk5GQj46PjIqHh4R+eXVvbmpmYF1ZVlVSTktIRUNDREZJRUdGRkZF' +
  'PTs7Ojo6OTo6OzxBSExPU1NXWVtcXGBkZmhpa25wcXR0dnZ7f4OBfH19fn+AgYOFhoeHh4iIio+TlpeXlZaXmZucnZ6en56cnpyenZyenZuamZqVlZOSkpGQjIaCfnh0cGlkYF1bV1RQTUtIRUJBQUFBRkFBQEA/' +
  'PDw4Nzg5Ojs8PT9AQ0VISk5RU1ZaXmFiZGZqbW9udHV3eXuAh4yQkYmIiIiIiIeHiIiIiImJjJKUlpuamZugnZ2en6CkpKWmqqqppKeopKOioqSempucm5iVkI6Jgnx2cGlnY2FfW1xYVE5KSkhDQkJGQ0VFQ0E9' +
  'PTw7PT8/QEBBQkRGSEpNUFNWWFpdXmBhY2VnaWpvdXd5foGGjZGYlZKSjo6Pj4+Pj46NjY2Oj5CRk5WVl5eamp2enZ2eoKSmpqSorKuwsq+srKyln52fnpuZlpSPhoB5dHJuamhlYVxbV1VTTklHRkdFREFBQUA/' +
  'RUdGR0hISUpLS01PUVNUVVZZXF5fYWNlaGlrbG9xdnh7f4OHjZWZnZydm5iXmZiYl5aVlJSTkpOTlJWXmpydnqCgn5+foKKlp6eprK+zuLKtqainpKGdnZuYk42Jh4V9eHVvbGllYl1bWVVVUVFRTU9OTkxKSEVF' +
  'S0xNT1BSU1RWV1hZWlpbXF1fYWNkZmhpamxucHN2eXt+goaMkJWanaOnpaOhoaChn5+enZuamJiXmJiYmpyfoqSlpaWmp6iorK6wsK+urq+vrqyqqKekoJ2Yko2IhH97d3FtamVhYFxZV1ZWWFhZWlpaV1RTUExL' +
  'UFFSVFVXWVxeYGFiY2RkZWdoaWtsbW1tb3FzdXd5fH+BhIiMkpidoKOjo6OgnqOkpaanoJqjpKGgnp2dnJ2foaWnqaqqra6vsrO1tbOysrKysLCvrKyrqaSZlZCLh4OAfHdzbmtoZWNhYGBhYmNkZGNgW1dUUU9P' +
  'V1hYWlxeYWNlZ2lqamtubm9wcnNydHR1dnZ5ent9f4GFiIuPk5WanqGioKChoaCio6Wmo5SioqSlpqinpqWjoqOnq62ur7K0t7q6u7q4t7a1tba1tLCtpqCdmZWQioaBfXh0cG5raWhnaGhpa2xramloY15bWVhY' +
  'Y2JjZGVmaGpsbW1vcXJzdHJ0d3l6e3p6ent7fX5/goSHjI+OlpiYlZaVlJiZm52fnpqbmqGkpKanqausrKysqqytsbS3tLa5vcLEwsLBvbu5trW1trawp6OfmpWRi4eCfXl0cW5sa2tsbG5vcXBwb25xbW5ua2Vj' +
  'b29tb29vcHBxcnN0c3Jzc3R2eXt8fXx8fHx9f4CBhIeKjpCbmZaXmpqYlpGRkZORk5aZnZ+ipaiqq6yrq6mpqayxsrS2uLq7vsLExMLBv726uLi1ubevq6WfmpWPioV/e3ZzcG5sa21vcHJyc3Nzc3N2e3h7eXdx' +
  'g3t5eHh4eHd4eXh3dnV0dXZ4ent8fX59fX5+gIGEiImMj5OcoJuYmJaQi4eGh4iJi4+UmZ6ipqmsrKmnp6anqaqtsLKztLvAwL/AwcHCwL66t7q7tbCsqKOdmJKMhoB7dnJubGtqa2xvcXR0dXd4d3d5fn6FgoOD' +
  'jo2Ig4B/f4B/fnt6eHd2d3d4ent8fH19fn+AgoSGiIuOkpeaoZ2ZmJSMiYaFhYOEhouSmJ6kp6qqqammpKSmqqutsLKzs7S6w8TCw8LBv7y2srGwrquno56Yk42GgHp0b2toZ2dnaWptcHN0dnl7fH6AhIaPkpCQ' +
  'nZmUj4qIh4aEgoB8e3l5eHh5ent6e3x9fX5/gIOGiIuOkpaYo6admZmRioeFg4CChYqRmJ6jp6mop6Wjp6KlqaytrrC0tbO0ub7BwL++urayr62rqKWhnZiTjYZ+d3FsZ2RiYmNjZWhrb3N2e4iBg4aJjJGXm5eY' +
  'paKalpWRjoyKhoF/fXt7enp6enp5ent9fX6AgoWHiImMkZWVo6Odm5mZjoiEgoCChYqSmJ2hpaampaKfn6GjpqqrrK6vs7GysbS6vb67ta+rqqmmoZ6dlZCKg3x1bmhkYF9dXV5gY2ZqbnV9iIyIjZCSlZ2kpaei' +
  'pqijnpuVkY2JhoSBf359e3t7e3t6enx9fn+AgoSGhoiMkZaXo6qhoJ+dlYuEgoCBhIqQlpugoqKhoJ+fn6Gkp6mqrbCsrayvq6yvtbS0s6unp6Sgm5iVjoeBenNsZmFbWFhXWllcYGRpcoOLkZiel5ucoairrra1' +
  'v6eso52Xk4+LiYaEf318e3p7fHt8fH1+f4CBgoOGiImNkJSanKapo5+fmpOGgoCBhouPk5ebnZ+enZ6ho6Slp6qrsLSurqmqqqOnr6mnp6eioJ2ZlZGNhn96cmtkX1lWV1pdaGZobnB3gY2UmKGro6inra+0uLy9' +
  'xaqwqKGalI+LiIiEgX99enl5e3x8fX5/gIKDhIaIi4yOkpacnLGnpqCblY+LgH6BiIqOj5KVmJucnJ2hpKmnqquxtLOys6+kopqcoZ6anJucmJaTjoqDfHVwamNgXFpYWFlha21wc3WCipOdpKqxta6zt7a/wcLC' +
  'xsK0rKGalZCLiIeEg357eXl6e31/gIKDhIWGh4iKjI6Qk5iemr22qKOckZGKf31+gYWHio2RlJibnJ2go6ioqauxsK6trq2gmpGTlZSPj5COkY+Lh4B4cWtnX1pYWFlaWl5tc3Z6fYOKkpqjq7S5v7i8wL/FyMjG' +
  'ycmxrKKbl5KOioWDf317enp8fX+Bg4SEhYWGiImKi42Pk5edn7S/p6OZjYmGhH98f4GChIeLkJWZmpueoaWrpqmwrqqlnpyVkY2Lk4yHiYmHh4WCe3RsZmBeV1RSU1dbYWRye4OFio6Sn6qytcLHxcPEycjPzM3K' +
  'yMu1raObmJSQi4eDgH59e3t7fYCChYaGhoaFhYaHiYuNk5edo7m/pqSbiYGBhIJ7f4KCgoOHjZKYmZqcn6GlpqirraOempONhIKChoh+f32Af3x3b2dgWVVUUE5PTlVdYmhzgIuSmJ+nsLfAxM3Pz83R0dfR2dfN' +
  'yMfErqSbmJORjo6Gg4B+fHx8foCDhYeHhoWEg4OEhYeLkJmfoMG9paOWiIB5en2AgYGCgIKIjpKWmZmbnZ2fn6WnoZuWj42FfXl4foN2dnR1c3BpYFhTTUdJR0pMUVZfZ3F7g5SfqK6zusLI0NPV1NTT09TS3NjR' +
  'x8K5raKbl5SRj4uKhYJ+fX1+foCBg4WFhYOBgYGBgoSHj5ivw8Grpp6NhIB5enx/e3+BgIOIjZOWmJmampqbnKSmnpeQi4B8eHJvaXNxbW1sZWJaT0hEQT1DQUZNVl9mc3qGjp2ttbi/xsvP2dnZ19nZ1tPZ2tTO' +
  'v7WwqKCcnJWSj42JhYSDgH9+fn5/gIKCgoB+fX1+gIOHjpaysK6ropeMfnh2dnl7en5+gIOJj5SWl5iZl5iZnJ+lnJKLhn95cmxoaGpmZGJcWFNKQTk0NDU2O0RTXWt4gY6TnKe1vcPM09fZ397b3d3Z18/V0srD' +
  'sauopZ+dmpWTk5CMiomGg399e3t6e3x+fn16enp7fYGHh6Giqaifl4uAd3Rvcnd8gXx9gYWMk5ibm5ubmJWVlpmck4uCfnh6cWpgXlpfXVpXTEQ7NComKCsyOUVUZXV+hpiotbuyvr3Q2t7j5urs5uHYztDLwry2' +
  'qqSin5+enJmYl5SRj4uIg4B9end2dnd5enl4eHh5fIGIlKGcpaSYioJ4cG5rbHJ8g4CBhImPlpufn52enpeTk5eQiIB3dnlzcWZbWFZXVlJJQDcwKxwaGyAsOkpbb3qTpK24wcjLzcvA3OHn8OLv0dvVz8fBurSw' +
  'pqKgn56dnJycm5mVkY2Ig397d3RycXJ0dXZ3eHl7f4SLkJ6goZuRhHt3cm5paHB8fYGFiIyRmJ6ioaCgoJ2Yk46MfHdydX5zc2paU1BRUElBNi4lGhMQEhopO05ibY+cqbS/y9XS1dTZ3+vq6+3q3tjQyMC7tK6q' +
  'pKGfnJycnZ6em5mWkYyGgXx3c29tbG1vcnR2eXt/hIiNlaiioZeKgXpvamxobW11fIWMk5aYnKGhoqKgn5+fmZOIe3Fvdn14eG1gU0xMSkQ7MSgdEwwJChUnOk9keoycqrjIztLQxOXk4+Hk4tzZ0tPKwby3sKyn' +
  'oZ+dm5ucnqCdm5eTjomDfXdybmpnZ2hrbnJ2en6Dh4uQmJ2gmI2CfXRpY2NlZm12gYuSlZianZ+jpKKgnpyfnZiOhXl6e3t5dW9lXk9JSEI7MScZEAsICBMlPkxjeoiVpLDC0NHb3t7n4t/f3NnRzc7Hv7mxraik' +
  'nZ2ZmJqbnZ6al5KOioR9d3JtaGRiYWNnbHF3fICEiY+VmpmjkYGCdG1mYl1bYWt1gYySlpqfoKSosK6sqqGhpZ+Wi4KAfHt5eXhoYVhIRkQ+MiQXEAsHDxMmP0ZfcoCKm6i1zNTc2t7d29va2NXQysfCubKuqKag' +
  'mpiWl5mampiUkY2JhX94cWplYFxbW15kanF3fYKHi5GWl5aHe3tzYGBXVVRYYW13f4aNlJqhpK2vta6rqKmopqGZjoiHg399gX94bmdVSUlBMiUZEg0REhYoPD1ZanSCkaCwvs3V39fW19PWzs3Pw7+5tK6tqqOg' +
  'l5iXlpiYlpOPi4iEgHt0bWZfWlZVVlpgaHB4foKHh4mTjYR1dmtfWkxOUVNZZW51fISNlpygpK6zsq6rqKajpJ+alJCOiYmFhIV9dGxjV1BCNiofGRgYERonOTxQYWx4i5SltsfOxc/Nz9DGucTBu7ezsK+mo5+b' +
  'lZSUlZaVko+Mh4SAe3dwaWFbVlJRU1hfZm93fn6DjI+LhX5zbGJaWERMT1ZgaW93gImTnamlrLCur62tpaWjo56bl5WWko6KiIuAf3ZsYldHPTInISEdHCAqOTxPXWVvgIubq7y9wsXGyMrLzrjAubCuqaagnZmY' +
  'kZKVlJSTkpKOiIJ+d3FrZF1YVFBPUlZeZG14gnp7gXx6endtZVZVVEFPVVpkbXN7hZGcoqirq7Kurausrqmmq6WempeZl5OQjoiHfm5nXl1ORjwzMSwsLC8wO0BOWGFrdYKQoLCxu72+wcbIyri9t7CppKGdnJaT' +
  'jYyQk5WVlJGWhoB6dG5oYVxWUk9OUFVcY256fXJveHtxbWxfUUpISkxSV19qdXuCi5efoaWnrba1r6yrr7GsrKelrpuam5aVk46Of2tgXV9XTkRCPjo6OTw9QkhOWF9lbnyImaGqsra5vMPGxa63sqqinZiVkY+Q' +
  'h4mMj5OVkI6NhH14cm1nYVtWUk9PUVVdZHF2c2ZmZ21qaGhZTkhJSEtQWWNve4OKkJifoqarsLi6tK+qrrK4ta2qqqKcm5mWlJSRh3RjYGhbUVFOSkZDQEFEREhNV11iaHWCkZ+grLK4ucDFrbayqaKdl5CNiYiH' +
  'hIiFiYyNioeCfnp1cWtlYFpVUlBRU1pdaG5wamdlaGhqaGBTS0lNTE5UXWl2hY6Um6CmqqmvtLG6urOxqqqvr62tr6egnJqbm5mTh3ZoamdsZV5TUk9DODZKVk5KWF5jaHF8ipijr6qzuL6+s7KpoJqUj4qGgoKE' +
  'gICBg4KCgX56eXZybWhjX1pWVFNVV1xiamtsbGZmZ2dmZFlQSUpQVVdcZG99i5mgp6yvr6+ztru+xcW9tq6qq6+vrailoJ6fopiQhHd5gIF3bWdgTE9NZWdkX19aX2FVYW53hpKfqbCrt7u1r6qim5WPiYWBgYKB' +
  'fn18fHt8e3l3dXFsaGVhXFlXVlZZYGFlbG1qZGhnZ2RmYFhOSk5VW15ja3aEkp+ts7i7uba3wr+/w8vKwrqvsLOvq6yckpidp6GUhIWNhX14b2xmTldtaGJfWllXXV9aX2lzgY+cp7Cws7i0rKael5GNhH9+fH5+' +
  'fHt5eXh5eHZ1cW5rZWFeW1lXV1pfY2dsb3JoZmRlZWRiX11YUlRZXWRpc3+Kl6SxvcTGxsS/v8bEwb7FxcPAvru5rZusqJyrqaeempiQhXpzZmReY2VrYF9aVVJPU1RXX2l1gY+apK+vtL6wpaSblI6Kg399fHx8' +
  'enl6e3t7eXh2c29rZmJeXVtbXGRsbnBzdXZsaGJgYmBeX19cWFpcYWhueYWQm6ezv8rR0s7Jx8fGzc3MyMXBw7+/rq27vLu3trCro5d0cG9lX1pdYF1JRz47RERNTUlRXWp4foyao6aqsLW9naSdlY6IhH98eXt6' +
  'fHx9f39/fXx6d3Nva2hlY2JjZGtxdHd5eHhybGZhYF9eXWFjZGZqaWt1f46Yo666w8zV1tTRzcnJz9HNyMjDycbDusHAu7CsqKKjm4h7eG1nYFlUWl1aU0Q7OztBREhQXGl2g4yUpKumqq6ynJafmpKMhoJ+fHx7' +
  'gYKEhYaGhYOAfXl2cm5qZ2doZ25ydnl/fHdxbGhmX1tcW11hZmptcXaBjpukrLS+x87W2trX09HNxcLExMvLvb/Cw7+6srCqoJmYioJ6c2xlYFpXU05MU0E2P0NITE5TW2Zzf4qRmqOmraqtrKuajZiRi4WAfX+B' +
  'iIqMjo+PjoyJhoN/enVxb25ubXBzdXd4dnRzbGdjYFxbWlpgZGhwc3iIk56stbjBydDX3NnY1dHNy8vHxcPGxsLEwL26tK+nopuShnt2cW9rY2FcV1RUUEpMVExPU1NWX2ZweoeQmJ+hpaqlpaKjp42XkoyFhoeH' +
  'gH98hJCWl5WSkI2JhYB7eHZ1d3l2dnRycW9tZmNfW1hWVlddYWtxdX2HmKOos7zFzNLX2NjX09PT0s7JwsHDxcO/u7aur6ijm5eSjYJ7dnNza2hkYFpXVFZXV1NTV1laXmdveYOPlZifo6OioZ+hpaiRk5OQjYV9' +
  'kI2QlJmglJOVl5eSjYiFgIB9fHp4dXBsamlkYVxYVFBRUlVbY2twdX6Mm6SvucHJ0tTV1tbV1dLT0tDLw727u7q1r62rqKKenJaUkY2Kg3x7c2xoZF9aWVhYXFlbW1lfYWdwd36EjpSanp+fnp6ho6Wnj5GMjo2M' +
  'jI2QmJmbnJyZnJeTko6KjIuGgn14cW5pZWNfWlVQTk1OUVVcY2h1fYiTnaexu8LJ0dfX1tbX1NXP0s/LxcG+u7iyq6WjoqCempqVlJKMhYOBeHFsZ2RgX11bWllXV1xeYGtvd32Di5OXmZybnJ+fnqGjoJeTkIyL' +
  'io+TlJeYmpycmZqZl5eXko2IhHt2cGlkYV1XVE9MT09SVVpkam95h5CYoauyvcXIzdTZ2tjV1NTSz8/MxsLBvraupqGhnZ2dm5iYlpKQi4aFfHZxbGlmY2JhX2JeX2BjZWdncHV+hIiOkJaZm5uenpybm5mUj4iI' +
  'j4+QkZKTl5eYm52enpmWkY6Lhnx2b2hlYVxWUlFRUlVXW2BlbHmCjJeepa+9x8PIy8/V2dva2NXW1M/Kx8TCv7ixqaCgoJ+cm5mYlZWPi4eFfXt2cW9tbGtqaGhlZGVlZ2tubnN4enyBhI+UlpeYmJqamJiWlZOQ' +
  'kI+Ojo+QkZKTlZWVlZSSj4eCf3l0cm9qZF9bWVpcXV9hZGZrc3yJk5+lrbK6wsXGzNLU1tnb29rX0c3KyMPAvLizr6mjoJ+fnpyZl5GPi4eDhH96dnR0cnNwbm1ubm5wc3V2dnd3e4SEiIyQkJSPkpKUlZaVlJGQ' +
  'joyLi4uLjo6NjY6Rko+Hg4OAfn97dHBsZGJjYmJlZ2dsbXB4gomOnKOqp6q0u8DGzM7T1dPU1dXSz8rIxsTBvbq4sa+rp6OfnJmXlJCNioeEg4F+fHt6eHd3dXd4dnV2eHl6e316eYODhomKi4yOjo6PkJGRkJCQ' +
  'jIuKioqJiomHhoB/f4CAgIOAfH57eHRwbm5ucnN1dXl8f4WLkpiboaiprbS3urzBxsjJzMvNzs3MzMvKycbCv728tK6opKGem5eUkpCNjIeGg4KBf4B+fHt6enh5enh6fX19fn6BgYGDhYaHiIqKi4uMjI2NjIyN' +
  'jIyNjYyKiIeEhYSFhIF/foCFf3x7e3t6eHh6fX+BhYmOkpKbn6Ghn6Glq7Cytbe5vL7BwsTCwcPEw8LCwMDAvru8ta+rpqOgnZmWlJGOjI2Kh4WEg4KBgYCBgIB+fn9+gIKDg4WGh4eIiImKiouLi4uLi4yMjIyM' +
  'joyMjI6OjIqJh4aGhIODgoKEhoaFhoaFhIWFhYiIiIySlpaUmZ+jp6qtr7CxsrS1t7q6t7KusLC1t7u6uru7uriysK6rp6Ohn5yamJaUkpCOjYuJiIeHhoWEhISDg4WHiIeIh4aHh4iMjI2MjIyNjY2Ojo6OjYyN' +
  'j46OjY2NjIyMi4uLi4uLi4uKioqKi42PkZGRkpSXl5icnp6goZyYmZ6ipaiqrbG0tbW1tLGxsLCxsrKwsrKxsbGwr66trKmopqShoJ+dnJuamJWUk5KSkY+Ojo+QkJCNi4qLjIuMjIuKioyNjYyMjIyLi4yMjY2O' +
  'kZKSk5OTlJSUk5OUlJSUlJSUlZWVlpeYmJmampubnJ2dnqChoqOkpKWmp6ipqampqqurq6urqqqrq6usrKuqqqqpqainp6alpKOioaCfnp2cm5qamZiXl5aWlZWVlZWWlZWWlpWTkpKSkZGTlJOSkpGQkJCQkJCR' +
  'lpeXl5eXl5eXmJiYmZmZmpqam5ucnJycnJycnZ2dnZ2enp+foKChoqOjo6OioqKio6OjoqKjo6Ojo6Ojo6Ojo6OioqKioqKioqKhoaCgn5+fn5+enZycm5ubmpqamZmYmJiYmJeWlpaXmZqamZeWlJSUlZWWlpaW' +
  'm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ubm5ub';

let egm96Grid = null;
function getEgm96Grid() {
  if (egm96Grid) return egm96Grid;
  const bin = atob(EGM96_B64);
  egm96Grid = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) egm96Grid[i] = bin.charCodeAt(i);
  return egm96Grid;
}

// Bilinearly interpolated official EGM96 geoid undulation (m, WGS84 ellipsoid minus MSL)
export function egm96Offset(latDeg, lonDeg) {
  const g = getEgm96Grid();
  const u = Math.max(0, Math.min(EGM96_NLAT - 1.0001, (latDeg + 90) / 3));
  let v = ((lonDeg + 180) / 3) % EGM96_NLON;
  if (v < 0) v += EGM96_NLON;
  const i0 = Math.floor(u), i1 = Math.min(EGM96_NLAT - 1, i0 + 1), fu = u - i0;
  const j0 = Math.floor(v), j1 = (j0 + 1) % EGM96_NLON, fv = v - j0;
  const at = (i, j) => g[i * EGM96_NLON + j] / 1.25 - 110;
  return (
    (at(i0, j0) * (1 - fv) + at(i0, j1) * fv) * (1 - fu) +
    (at(i1, j0) * (1 - fv) + at(i1, j1) * fv) * fu
  );
}

const TILE_VERT = /* glsl */`
varying vec2 vUv;
varying vec3 vRel;
uniform vec4 uUvTransform;
void main() {
  vUv = uv * uUvTransform.zw + uUvTransform.xy;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vRel = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * mv;
}`;

const TILE_FRAG = /* glsl */`
precision highp float;
uniform sampler2D map;
uniform vec3 uBaseColor;
uniform vec2 uCamXZ;
varying vec2 vUv;
varying vec3 vRel;
${ATMO_GLSL}
${CLOUD_COVER_GLSL}

float detailHash(vec2 p) {
  p = fract(p * vec2(233.34, 851.73));
  p += dot(p, p + 23.45);
  return fract(p.x * p.y);
}
float detailNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = detailHash(mod(i, 1024.0)), b = detailHash(mod(i + vec2(1.0, 0.0), 1024.0));
  float c = detailHash(mod(i + vec2(0.0, 1.0), 1024.0)), d = detailHash(mod(i + vec2(1.0, 1.0), 1024.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
  // Negative mip bias (-0.45) + 16x hardware anisotropy keeps oblique runways & roofs razor-sharp
  vec3 albedo = texture2D(map, vUv, -0.45).rgb * uBaseColor;
  float dist = length(vRel);
  vec3 dir = vRel / max(dist, 1e-3);
  // Recover curved-Earth MSL altitude for distant mountain peaks & cloud-base shadows
  float vAlt = uCamAlt + vRel.y + dot(vRel.xz, vRel.xz) * (0.5 / 6371008.8);
  vec2 xz = vRel.xz + uCamXZ;

  // Sub-decimeter tactile surface micro-grain within 65 m so close-up runway asphalt & rock faces never look soft
  float nearFade = 1.0 - smoothstep(8.0, 65.0, dist);
  if (nearFade > 0.005) {
    float g1 = detailNoise(xz * 4.5);
    float g2 = detailNoise(xz * 21.0 + 17.3);
    float micro = (g1 * 0.6 + g2 * 0.4) - 0.5;
    albedo *= 1.0 + micro * 0.085 * nearFade;
  }

  // Cloud deck shadow projected onto Google 3D photogrammetry
  float up = max(uLightDir.y, 0.06);
  vec2 sp = xz + uLightDir.xz * ((uLow.x + uLow.y) * 0.5 - vAlt) / up;
  float shade = 1.0 - 0.72 * cloudCover(sp, uLow.z) * step(vAlt, uLow.x);
  shade *= 1.0 - 0.50 * cloudCover(sp * 0.37 + 9000.0, uMid.z);

  // Subtle 3D geometric normal sun-relief shading so ridges, facades, and trees pop with crisp depth
  vec3 dxPos = dFdx(vRel);
  vec3 dyPos = dFdy(vRel);
  vec3 gNorm = cross(dxPos, dyPos);
  float nLen2 = dot(gNorm, gNorm);
  float relief = 1.0;
  if (nLen2 > 1e-10) {
    gNorm *= inversesqrt(nLen2);
    if (dot(gNorm, -dir) < 0.0) gNorm = -gNorm;
    float ndl = clamp(dot(gNorm, uLightDir), 0.0, 1.0);
    relief = mix(1.0, 0.80 + 0.32 * ndl, 0.42);
  }

  // Google photogrammetry is photographed in daylight; scale smoothly by current sun, relief & sky radiance
  float sunElev = clamp(uLightDir.y, 0.0, 1.0);
  vec3 light = uSunLight * (0.22 + 0.78 * sunElev) * shade * relief * 0.90 + uAmbient * 1.12;
  vec3 col = albedo * light;

  if (uNight > 0.01) {
    float lum = dot(albedo, vec3(0.3, 0.5, 0.2));
    float warm = smoothstep(0.22, 0.55, lum);
    col += uNight * warm * vec3(1.0, 0.72, 0.38) * 0.035;
  }

  col = applyHaze(col, dir, dist, vAlt);
  // Alpha stores scene distance in km for the volumetric cloud raymarcher in js/clouds.js!
  gl_FragColor = vec4(col, dist * 0.001);
}`;

const WHITE_TEX = (() => {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
})();

export function isGoogleKeyCleared() {
  try { return (localStorage.getItem(KEY_STORAGE) || '').trim() === CLEARED_SENTINEL; } catch (e) { return false; }
}

export function getSavedGoogleKey() {
  try {
    const raw = (localStorage.getItem(KEY_STORAGE) || '').trim();
    if (raw === CLEARED_SENTINEL) return '';
    return raw;
  } catch (e) {
    return '';
  }
}

export function saveGoogleKey(key) {
  const clean = (key || '').trim();
  try {
    if (clean) localStorage.setItem(KEY_STORAGE, clean);
    else localStorage.setItem(KEY_STORAGE, CLEARED_SENTINEL);
  } catch (e) {}
  return clean;
}

export class GooglePhotorealisticTiles {
  constructor(world, worldCam, renderer) {
    this.world = world;
    this.cam = worldCam;
    this.renderer = renderer;

    this.group = new THREE.Group();
    this.group.visible = false;
    this.world.add(this.group);

    this.enabled = false;
    this.tiles = null;
    this._activeKey = '';
    this.rootSessionsUsed = 0;
    this.status = 'idle';       // 'idle' | 'connecting' | 'streaming' | 'paused' | 'error'
    this.errorMsg = '';
    this.onFallback = null;     // callback(errMessage)

    this.uniforms = { uCamXZ: { value: new THREE.Vector2() } };
    this.geoidOffset = 0;       // WGS84 ellipsoidal height minus MSL elevation (m)
    this.localDatumBias = 0;    // Fine runway/DEM vertical trim (m) on top of EGM96 geoid
    this._datumCalibrated = false;
    this._surfaceReady = false;
    this._bestCalibErr = Infinity;
    this._calibTimer = 0;

    this._raycaster = new THREE.Raycaster();
    this._rayOrigin = new THREE.Vector3();
    this._rayDown = new THREE.Vector3(0, -1, 0);
    this._hits = [];
    this._resVec = new THREE.Vector2(1920, 1080);

    this._draco = null;
    this._unloadPlugin = null;
    this.quality = {
      errorTarget: 4.0,
      cacheBytes: 2.0 * 1024 * 1024 * 1024,
      dracoWorkers: 8,
      parseJobs: 12,
      downloadJobs: 36,
    };
    this._attributions = [];
    this._lastCredit = 'Google Photorealistic 3D Tiles · © Google';
  }

  setQualityProfile(profile = {}) {
    Object.assign(this.quality, profile);
    if (this._draco && this.quality.dracoWorkers) {
      this._draco.setWorkerLimit(this.quality.dracoWorkers);
    }
    if (this.tiles) this._applyTilesQuality();
  }

  _applyTilesQuality() {
    const tiles = this.tiles;
    if (!tiles) return;
    const q = this.quality;
    tiles.errorTarget = q.errorTarget;
    tiles.maxDepth = 30;
    tiles.loadSiblings = true;
    if (tiles.lruCache) {
      tiles.lruCache.minBytesSize = q.cacheBytes;
      tiles.lruCache.maxBytesSize = Math.round(q.cacheBytes * 1.45);
      tiles.lruCache.minSize = 14000;
      tiles.lruCache.maxSize = 20000;
    }
    if (this._unloadPlugin) {
      this._unloadPlugin.bytesTarget = q.cacheBytes;
    }
    if (tiles.parseQueue) tiles.parseQueue.maxJobs = q.parseJobs;
    if (tiles.downloadQueue) tiles.downloadQueue.maxJobsPerOrigin = q.downloadJobs;
    this._syncResolution();
  }

  _syncResolution() {
    if (!this.tiles) return;
    if (this.renderer.getDrawingBufferSize) {
      this.renderer.getDrawingBufferSize(this._resVec);
    } else {
      this.renderer.getSize(this._resVec);
    }
    this.tiles.setResolution(this.cam, Math.max(1, this._resVec.x), Math.max(1, this._resVec.y));
  }

  // Returns true once fine photogrammetry right underneath the aircraft is loaded and datum-locked
  // (or >=16 fine ocean/coastal tiles are visible), ensuring a seamless 1-frame swap from DEM terrain.
  get hasVisibleTiles() {
    if (!this.enabled || !this.tiles || !this.tiles.visibleTiles || this.tiles.visibleTiles.size === 0) {
      return false;
    }
    if (this._surfaceReady) return true;
    if (this.tiles.visibleTiles.size >= 16) {
      for (const tile of this.tiles.visibleTiles) {
        if (tile.geometricError < 25) return true;
      }
    }
    return false;
  }

  get pendingCount() {
    if (!this.enabled || !this.tiles || !this.tiles.stats) return 0;
    const s = this.tiles.stats;
    return (s.downloading || 0) + (s.parsing || 0);
  }

  resetLocationDatum(latDeg, lonDeg) {
    this.localDatumBias = 0;
    this.geoidOffset = egm96Offset(latDeg, lonDeg);
    this._datumCalibrated = false;
    this._surfaceReady = false;
    this._bestCalibErr = Infinity;
    this._calibTimer = 0;
  }

  // Enable or pause Google 3D Tiles WITHOUT destroying the 3-hour session token!
  setEnabled(on, apiKey = getSavedGoogleKey() || GOOGLE_PROXY_TOKEN) {
    const key = (apiKey || GOOGLE_PROXY_TOKEN).trim();
    if (!on) {
      this.enabled = false;
      this.group.visible = false;
      if (this.status !== 'error') this.status = this.tiles ? 'paused' : 'idle';
      return true;
    }
    if (!key) {
      this.enabled = false;
      this.group.visible = false;
      this.status = 'idle';
      this.errorMsg = 'Enter a Google Maps Platform API key to enable Google Earth 3D.';
      return false;
    }

    // Reuse existing TilesRenderer session if key hasn't changed (0 additional root requests!)
    if (!this.tiles || this._activeKey !== key) {
      this._initSession(key);
    }

    this.enabled = true;
    this.group.visible = this.hasVisibleTiles;
    this.errorMsg = '';
    this.status = this.hasVisibleTiles ? 'streaming' : 'connecting';
    return true;
  }

  _initSession(apiKey) {
    if (this.tiles) {
      this.group.remove(this.tiles.group);
      this.tiles.dispose();
      this.tiles = null;
    }
    if (!this._draco) {
      this._draco = new DRACOLoader();
      this._draco.setDecoderPath(new URL('../vendor/draco/', import.meta.url).href);
      this._draco.setDecoderConfig({ type: 'wasm' });
      this._draco.setWorkerLimit(this.quality.dracoWorkers || 8);
      if (typeof window !== 'undefined') this._draco.preload();
    }

    const tiles = new TilesRenderer();
    const authPlugin = new GoogleCloudAuthPlugin({
      apiToken: apiKey,
      autoRefreshToken: true,
      useRecommendedSettings: true,
    });
    const savedSess = loadSavedGoogleSession(apiKey);
    if (savedSess && savedSess.session) {
      authPlugin.auth.sessionToken = savedSess.session;
      authPlugin.auth._cachedRootJson = savedSess.rootJson || null;
      worldCacheStats.sessionReused = true;
    } else {
      this.rootSessionsUsed++;
    }
    authPlugin.fetchData = (url, options) => cachedGoogleTileFetch(authPlugin.auth, url, options);
    tiles.registerPlugin(authPlugin);
    tiles.registerPlugin(new GLTFExtensionsPlugin({
      dracoLoader: this._draco,
      autoDispose: false,
    }));
    this._unloadPlugin = new UnloadTilesPlugin({
      delay: 20000,
      bytesTarget: this.quality.cacheBytes,
    });
    tiles.registerPlugin(this._unloadPlugin);

    tiles.group.matrixAutoUpdate = false;
    tiles.setCamera(this.cam);
    this.tiles = tiles;
    this._applyTilesQuality();

    tiles.addEventListener('load-model', ({ scene }) => {
      this._patchModel(scene);
      if (this.enabled && this.hasVisibleTiles) this.status = 'streaming';
    });

    tiles.addEventListener('load-error', (ev) => {
      const code = ev && ev.error && (ev.error.status || ev.error.code);
      const msg = (ev && ev.error && ev.error.message) || String(code || 'Request failed');
      if (code === 400 || code === 401 || code === 403 || code === 429 || /root\.json|key|auth|quota|403|400|429/i.test(msg + ' ' + (ev.url || ''))) {
        clearGoogleSessionCache().catch(() => {});
        this.status = 'error';
        this.errorMsg = code === 429
          ? 'Google 3D Tiles quota cap reached — switched to keyless Satellite HD.'
          : 'Google API key rejected (enable "Map Tiles API" in Google Cloud Console).';
        this.enabled = false;
        this.group.visible = false;
        if (this.onFallback) this.onFallback(this.errorMsg);
      }
    });

    this.group.add(tiles.group);
    this.tiles = tiles;
    this._activeKey = apiKey;
  }

  _patchModel(scene) {
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    scene.traverse((obj) => {
      if (!obj.isMesh) return;
      const oldMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      const tex = (oldMat && oldMat.map) || WHITE_TEX;
      if (tex && tex !== WHITE_TEX) {
        tex.colorSpace = THREE.SRGBColorSpace;
        // Enable trilinear mipmaps so full 16x hardware anisotropic filtering activates on oblique runways & roofs
        if (!tex.isCompressedTexture) {
          tex.generateMipmaps = true;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.needsUpdate = true;
        }
        tex.anisotropy = maxAniso;
      }
      const baseCol = (oldMat && oldMat.color) ? oldMat.color.clone() : new THREE.Color(1, 1, 1);
      const uvT = new THREE.Vector4(
        tex.offset ? tex.offset.x : 0,
        tex.offset ? tex.offset.y : 0,
        tex.repeat ? tex.repeat.x : 1,
        tex.repeat ? tex.repeat.y : 1
      );
      obj.material = new THREE.ShaderMaterial({
        vertexShader: TILE_VERT,
        fragmentShader: TILE_FRAG,
        uniforms: {
          map: { value: tex },
          uBaseColor: { value: baseCol },
          uUvTransform: { value: uvT },
          ...this.uniforms,
          ...atmoUniforms,
          ...cloudUniforms,
        },
        side: THREE.FrontSide,
        blending: THREE.NoBlending,
      });
      if (oldMat && oldMat.dispose) oldMat.dispose();
    });
  }

  onResize() {
    this._syncResolution();
  }

  // Update 64-bit WGS84 ECEF -> Camera-Centered Local ENU (+X East, +Y Up, +Z South) transform & stream LODs
  update(dt, geo, camLocal, refMslFn, probe = null) {
    if (!this.enabled || !this.tiles || !geo) return;

    this.uniforms.uCamXZ.value.set(camLocal.e, -camLocal.n);

    const latDeg = geo.lat(camLocal.n);
    const lonDeg = geo.lon(camLocal.e);
    const baseGeoid = egm96Offset(latDeg, lonDeg);
    this.geoidOffset = baseGeoid + this.localDatumBias;

    const lat = latDeg * DEG2RAD;
    const lon = lonDeg * DEG2RAD;
    const sinPhi = Math.sin(lat), cosPhi = Math.cos(lat);
    const sinLam = Math.sin(lon), cosLam = Math.cos(lon);
    const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinPhi * sinPhi);

    // Orthonormal local basis rows in ECEF: +X = East, +Y = Up, +Z = South (-North)
    const Ex = -sinLam,          Ey = cosLam,           Ez = 0;
    const Ux = cosPhi * cosLam,  Uy = cosPhi * sinLam,  Uz = sinPhi;
    const Sx = sinPhi * cosLam,  Sy = sinPhi * sinLam,  Sz = -cosPhi;

    const applyGroupTransform = () => {
      const hEll = camLocal.u + this.geoidOffset;
      const Cx = (N + hEll) * cosPhi * cosLam;
      const Cy = (N + hEll) * cosPhi * sinLam;
      const Cz = (N * (1 - WGS84_E2) + hEll) * sinPhi;
      const tx = -(Ex * Cx + Ey * Cy + Ez * Cz);
      const ty = -(Ux * Cx + Uy * Cy + Uz * Cz);
      const tz = -(Sx * Cx + Sy * Cy + Sz * Cz);
      this.tiles.group.matrix.set(
        Ex, Ey, Ez, tx,
        Ux, Uy, Uz, ty,
        Sx, Sy, Sz, tz,
        0,  0,  0,  1
      );
      this.tiles.group.updateMatrixWorld(true);
    };

    applyGroupTransform();

    this.cam.updateMatrixWorld();
    this._syncResolution();
    this.tiles.update();

    // Calibrate fine local vertical trim against high-LOD photogrammetry tiles (geometricError <= 12 m)
    // BEFORE deciding visibility so the very first visible frame already has exact runway wheel alignment!
    this._calibTimer -= dt;
    if (this.tiles.visibleTiles.size > 0 && (!this._datumCalibrated || this._calibTimer <= 0)) {
      this._calibTimer = this._datumCalibrated ? 1.5 : 0.15;
      const prevOffset = this.geoidOffset;
      this._calibrateDatum(camLocal, baseGeoid, refMslFn, probe);
      if (Math.abs(this.geoidOffset - prevOffset) > 0.02) applyGroupTransform();
    }

    const ready = this.hasVisibleTiles;
    this.group.visible = ready;
    if (ready && this.status === 'connecting') {
      this.status = 'streaming';
    }
  }

  _calibrateDatum(camLocal, baseGeoid, refMslFn, probe) {
    if (!refMslFn || !this.tiles) return;
    const pe = probe ? probe.e : camLocal.e;
    const pn = probe ? probe.n : camLocal.n;
    const onGround = probe ? !!probe.onGround : false;
    const agl = probe && Number.isFinite(probe.agl) ? probe.agl : 100;

    // Once locked to leaf tiles, keep datum frozen while airborne so buildings/cliffs never shift runway height
    if (this._datumCalibrated && !onGround && agl > 25) return;

    const rx = pe - camLocal.e;
    const rz = -(pn - camLocal.n);
    if (rx * rx + rz * rz > 40000) return; // probe must be within 200 m of camera

    this._rayOrigin.set(rx, 4500, rz);
    this._raycaster.set(this._rayOrigin, this._rayDown);
    this._raycaster.near = 1;
    this._raycaster.far = 12000;
    this._hits.length = 0;
    this.tiles.raycast(this._raycaster, this._hits);
    if (!this._hits.length) return;

    // Strictly accept ONLY high-resolution photogrammetry leaf/near-leaf tiles (geometricError <= 10 m),
    // never coarse regional parent meshes! Pick the lowest fine hit (runway/ground beneath any wires/trees).
    let chosen = null;
    let chosenErr = Infinity;
    for (let i = 0; i < this._hits.length; i++) {
      const h = this._hits[i];
      const t = h.object && h.object.userData && h.object.userData.tile;
      const gErr = t && Number.isFinite(t.geometricError) ? t.geometricError : Infinity;
      if (gErr <= 10.0) {
        if (!chosen || h.point.y < chosen.point.y) {
          chosen = h;
          chosenErr = gErr;
        }
      }
    }
    if (!chosen) return;

    const expectedMsl = refMslFn(pe, pn);
    if (!Number.isFinite(expectedMsl)) return;

    // Exact relation: tileMslApparent = H_tile_wgs84 - (baseGeoid + localDatumBias).
    // Setting tileMslApparent == expectedMsl yields targetBias = localDatumBias + (tileMslApparent - expectedMsl).
    const tileMslApparent = camLocal.u + chosen.point.y;
    const err = tileMslApparent - expectedMsl;
    const rawTargetBias = this.localDatumBias + err;

    if (onGround || agl < 30) {
      if (Math.abs(rawTargetBias) <= 32) {
        const alpha = (!this._datumCalibrated || chosenErr < this._bestCalibErr * 0.75) ? 1.0 : 0.25;
        this.localDatumBias += (rawTargetBias - this.localDatumBias) * alpha;
        this.geoidOffset = baseGeoid + this.localDatumBias;
        this._bestCalibErr = Math.min(this._bestCalibErr, chosenErr);
        this._surfaceReady = true;
        if (chosenErr <= 3.5) this._datumCalibrated = true;
      }
    } else if (!this._datumCalibrated) {
      // Airborne spawn: clamp tightly (+-10 m) so a building roof or tree under the glider cannot skew valley floor
      const clamped = Math.max(-10, Math.min(10, rawTargetBias));
      this.localDatumBias += (clamped - this.localDatumBias) * 0.3;
      this.geoidOffset = baseGeoid + this.localDatumBias;
      this._surfaceReady = true;
      if (chosenErr <= 4.5) this._datumCalibrated = true;
    }
  }

  getCreditHtml() {
    if (!this.tiles) return this._lastCredit;
    this._attributions.length = 0;
    this.tiles.getAttributions(this._attributions);
    const parts = this._attributions.filter((a) => a.type === 'string' && a.value).map((a) => a.value);
    if (parts.length) {
      const clean = parts.join(' · ').replace(/[<>&]/g, '');
      this._lastCredit = `Google Photorealistic 3D Tiles · © Google (${clean})`;
    }
    return this._lastCredit;
  }
}
