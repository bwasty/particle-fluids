# particle-fluids

Real-time rendering of liquids from particles: the code of my 2012 master's thesis, revived in 2026 with WebGPU.

**→ [Live demo, talk and thesis PDF](https://bwasty.github.io/particle-fluids/)** (the demo needs a WebGPU browser)

## 2026: WebGPU revival

The fluid now runs in the browser. Several simulation backends (position-based fluids, a level-set grid liquid, MLS-MPM,
APIC/FLIP) are combined with several surface methods (screen-space filters, meshes, ray marching), measured on a Mac
and a Steam Deck. The source will be published here together with the finished thesis.

## three.js library

Particle liquids for your own three.js `WebGPURenderer` scenes, MIT-licensed: see [`three/`](three/) for install and usage (release `three-v0.1.0`).

## 2012: this repository

A partial implementation of

> van der Laan, Wladimir J., Simon Green, and Miguel Sainz. "Screen space fluid rendering with curvature flow."
> Proceedings of the 2009 symposium on Interactive 3D graphics and games. ACM, 2009.

built with Ogre, Qt and NVIDIA PhysX (Windows, Visual Studio). Good overview:
[Screen Space Fluid Rendering for Games (GDC 2010)](http://developer.download.nvidia.com/presentations/2010/gdc/Direct3D_Effects.pdf)

### Video (2012)
<a href="http://www.youtube.com/watch?feature=player_embedded&v=6fRd4qMZs7s" target="_blank"><img src="https://user-images.githubusercontent.com/1647415/28491134-62777f72-6eeb-11e7-832d-d431427f8494.png" /></a>
