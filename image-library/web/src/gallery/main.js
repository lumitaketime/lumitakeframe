import { mount } from "svelte";
import "../app.css";
import { localeReady } from "../i18n/index.svelte.js";
import Gallery from "./Gallery.svelte";

// 等這次要用的語言下載好才開始畫
localeReady.then(() => mount(Gallery, { target: document.getElementById("app") }));
