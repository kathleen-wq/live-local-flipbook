import "./style.css";
import { mount } from "./reader";

const app = document.querySelector("#app");
if (app instanceof HTMLElement) mount(app);
