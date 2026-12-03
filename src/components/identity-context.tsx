"use client";

import { createContext, useContext } from "react";
import { readIdentity } from "@/config/identity";

export const IdentityContext = createContext(readIdentity({}));
export const useIdentity = () => useContext(IdentityContext);
