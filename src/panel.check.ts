import { sample } from "./sample";
import { defineCheck } from "orca/testing";
export default defineCheck({ linked: { requests: { inspect: () => sample } } });
