// SPDX-License-Identifier: Apache-2.0
/**
 * The GICS sectors as ranges of SEC SIC codes, the industry code EDGAR keeps for each filer. The two
 * classifications differ at the edges; this maps each SIC industry to the sector it mostly belongs to.
 */

import type { SECTORS } from "../capabilities.js";

type Range = readonly [number, number];

export const SECTOR_SIC: { readonly [S in (typeof SECTORS)[number]]: readonly Range[] } = {
  energy: [
    [1300, 1399],
    [2900, 2999],
    [4610, 4619],
    [4920, 4923],
    [5170, 5172],
  ],
  materials: [
    [1000, 1099],
    [1400, 1499],
    [2400, 2499],
    [2600, 2699],
    [2800, 2829],
    [2845, 2899],
    [3200, 3299],
    [3300, 3399],
    [3410, 3412],
    [5050, 5052],
  ],
  industrials: [
    [1500, 1799],
    [3400, 3409],
    [3413, 3569],
    [3580, 3599],
    [3610, 3629],
    [3700, 3719],
    [3720, 3729],
    [3730, 3799],
    [3820, 3829],
    [4000, 4499],
    [4500, 4599],
    [4700, 4799],
    [5000, 5049],
    [5060, 5099],
    [7380, 7389],
    [8700, 8748],
  ],
  consumer_discretionary: [
    [2300, 2399],
    [2500, 2599],
    [3010, 3199],
    [3630, 3652],
    [3711, 3716],
    [3751, 3751],
    [3940, 3949],
    [5200, 5399],
    [5500, 5699],
    [5700, 5736],
    [5800, 5999],
    [7000, 7099],
    [7900, 7999],
    [8200, 8299],
  ],
  consumer_staples: [
    [100, 299],
    [2000, 2099],
    [2100, 2199],
    [2840, 2844],
    [5140, 5149],
    [5400, 5499],
    [5912, 5912],
  ],
  health_care: [
    [2830, 2836],
    [3841, 3851],
    [5047, 5047],
    [5122, 5122],
    [8000, 8099],
    [8731, 8734],
  ],
  financials: [
    [6000, 6411],
    [6700, 6797],
    [6799, 6799],
  ],
  information_technology: [
    [3570, 3579],
    [3660, 3699],
    [3810, 3812],
    [3825, 3829],
    [5045, 5045],
    [7370, 7379],
  ],
  communication_services: [
    [2710, 2799],
    [4800, 4899],
    [7810, 7841],
  ],
  utilities: [
    [4900, 4919],
    [4924, 4999],
  ],
  real_estate: [
    [6500, 6553],
    [6798, 6798],
  ],
};
