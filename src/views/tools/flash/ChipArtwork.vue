<template>
  <svg class="chip-art" viewBox="0 0 400 170" fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="chip-halo">
        <stop stop-color="#306bff" stop-opacity=".23" />
        <stop offset="1" stop-color="#306bff" stop-opacity="0" />
      </radialGradient>
      <linearGradient id="chip-lid" x1="0" y1="0" x2=".82" y2="1">
        <stop stop-color="#385eaa" />
        <stop offset="1" stop-color="#132345" />
      </linearGradient>
      <linearGradient id="chip-edge">
        <stop stop-color="#385f9a" />
        <stop offset=".5" stop-color="#98cdff" />
        <stop offset="1" stop-color="#385f9a" />
      </linearGradient>
      <g id="traces" stroke="#599aff" stroke-width="1.1">
        <path d="M153 67l-31-18H83L60 26H30M144 75l-25-14H96M124 81H62L48 67H8M133 89H83l-22 22H24M148 100l-42 24H75M165 110l-50 29H92" opacity=".38"/>
        <path d="M99 73h-9L64 47H41M130 98h-23l-18 10H74M149 132l-38 22H72" opacity=".16" />
        <circle v-for="[x,y] in nodes" :key="x" :cx="x" :cy="y" r="2.4" fill="#12203c" opacity=".7"/>
      </g>
      <g id="pins">
        <path v-for="i in 9" :key="i" :transform="'translate(' + i*6.4 + ' ' + i*3.7 + ')'"
          d="M133 76v7l-8 5v3l4 2 9-6V76Z" fill="#4e7dca" stroke="#87c1ff" stroke-width=".8" />
      </g>
    </defs>
    <ellipse cx="200" cy="86" rx="180" ry="84" fill="url(#chip-halo)" />
    <use href="#traces" />
    <use href="#traces" transform="translate(400 0) scale(-1 1)" />
    <path d="M112 103l88-51 88 51-88 51Z" stroke="#679aff" opacity=".25"/>
    <path d="M121 97l79-46 79 46-79 46Z" fill="#0f1a35" stroke="#4475d8"/>
    <use href="#pins" />
    <use href="#pins" transform="translate(400 0) scale(-1 1)" />
    <path d="M130 69v16q0 4 5 7l59 34q6 4 12 0l59-34q5-3 5-7V69" fill="#182d5c" stroke="url(#chip-edge)" stroke-width="1.5"/>
    <path d="M200 110v17M131 80l69 40 69-40" stroke="#6ba1ff" opacity=".5"/>
    <path d="M135 63l59-34q6-4 12 0l59 34q10 6 0 12l-59 34q-6 4-12 0l-59-34q-10-6 0-12Z"
      fill="url(#chip-lid)" stroke="url(#chip-edge)" stroke-width="2"/>
    <path d="M144 69l56-32 56 32-56 32Z" stroke="#9fc6ff" opacity=".38"/>
    <path d="M214 48l-40 24 22 2-11 17 41-26-23-1Z" fill="#acd7ff"/>
    <ellipse cx="160" cy="69" rx="3" ry="1.8" fill="#8cbdff"/>
  </svg>
</template>
<script setup lang="ts">
const nodes = [[30, 26], [96, 61], [8, 67], [24, 111], [75, 124], [92, 139]];
</script>
