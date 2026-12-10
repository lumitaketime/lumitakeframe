"""The photo wall's rooms, and the sections of wall each is made of.

Sizes are in metres. x runs along the wall from the section's centre, z up from the floor. A section
is exactly one camera width of wall; sections are rendered one by one and joined in any order, so
only plain wall may reach their edges and the room's light repeats every section width.

A frame: (kind, cx, cz, window w, window h, mat margin, moulding, extra)
  kind   'hang' on the wall, or 'lean' on the furniture top (cz is then ignored)
  window the photo's visible size; its shape decides which photos go there
  extra  dict: finish (frame material), depth, label (True: a label card to its right)
"""

HOME = dict(
    camera=dict(width=3.4, dist=6.2, z=1.36, shift=0.0),
    wall=(.80, .795, .775), light='window', floor='none', ink='#34302b', lettering='serif',
    sections=[
        dict(id='h1', furniture=[('sideboard', -1.25, 1.25, .78, 'walnut', 4)], frames=[
            ('hang', -.18, 1.38, .62, .413, .10, .024, dict(finish='black')),
            ('hang', .78, 1.56, .24, .32, .065, .022, dict(finish='oak')),
            ('lean', -.95, 0, .15, .20, .04, .016, dict(finish='black')),
            ('lean', .88, 0, .17, .113, .035, .018, dict(finish='white')),
        ]),
        dict(id='h2', furniture=[('console', -1.45, -.05, .80, 'oak')], frames=[
            ('hang', -.97, 1.33, .24, .16, .05, .018, dict(finish='black')),
            ('hang', -.45, 1.33, .24, .16, .05, .018, dict(finish='black')),
            ('hang', -.97, 1.66, .24, .16, .05, .018, dict(finish='black')),
            ('hang', -.45, 1.66, .24, .16, .05, .018, dict(finish='black')),
            ('hang', .86, 1.45, .40, .533, .08, .026, dict(finish='walnut')),
            ('lean', -1.2, 0, .13, .18, .035, .016, dict(finish='oak')),
        ]),
        dict(id='h3', furniture=[('cabinet', -1.05, 1.05, .62, 'white')], frames=[
            ('hang', .08, 1.30, .78, .52, .10, .028, dict(finish='oak')),
            ('hang', -1.08, 1.55, .17, .227, .045, .018, dict(finish='white')),
            ('lean', .78, 0, .19, .127, .035, .018, dict(finish='black')),
        ]),
        dict(id='h4', furniture=[('ledge', -1.3, 1.3, 1.02, 'paleoak')], frames=[
            ('lean', -.95, 0, .30, .20, .05, .02, dict(finish='black')),
            ('lean', -.40, 0, .20, .267, .045, .02, dict(finish='oak')),
            ('lean', .18, 0, .27, .18, .045, .02, dict(finish='walnut')),
            ('lean', .80, 0, .17, .227, .04, .018, dict(finish='white')),
            ('hang', -.55, 1.78, .34, .227, .06, .02, dict(finish='black')),
            ('hang', .45, 1.80, .30, .20, .06, .02, dict(finish='oak')),
        ]),
        dict(id='h5', furniture=[('sideboard', -1.1, 1.1, .76, 'black', 3)], frames=[
            ('lean', -.48, 0, .40, .533, .08, .026, dict(finish='oak')),
            ('hang', .52, 1.56, .42, .28, .07, .022, dict(finish='black')),
            ('lean', .72, 0, .16, .107, .03, .016, dict(finish='white')),
        ]),
        dict(id='h6', title=(0, 1.5, 2.0, .6), furniture=[('sideboard', -.95, .95, .78, 'walnut', 3)], frames=[]),
    ],
)

PLAIN = dict(
    camera=dict(width=3.6, dist=6.4, z=1.5, shift=0.0),
    wall=(.81, .805, .79), light='window', floor='none', ink='#34302b', lettering='serif',
    sections=[
        dict(id='w1', frames=[
            ('hang', -1.15, 1.5, .48, .32, .08, .022, dict(finish='black')),
            ('hang', 0, 1.52, .34, .453, .08, .022, dict(finish='oak')),
            ('hang', 1.15, 1.5, .48, .32, .08, .022, dict(finish='white')),
        ]),
        dict(id='w2', frames=[
            ('hang', -.6, 1.5, .44, .587, .09, .026, dict(finish='walnut')),
            ('hang', .6, 1.5, .44, .587, .09, .026, dict(finish='black')),
        ]),
        dict(id='w3', frames=[
            ('hang', -.12, 1.5, .62, .413, .09, .024, dict(finish='black')),
            ('hang', .82, 1.68, .22, .293, .05, .018, dict(finish='oak')),
            ('hang', .82, 1.25, .22, .147, .045, .018, dict(finish='white')),
            ('hang', -1.02, 1.66, .26, .173, .05, .018, dict(finish='white')),
            ('hang', -1.02, 1.30, .20, .267, .05, .018, dict(finish='black')),
        ]),
        dict(id='w4', frames=[
            ('hang', 0, 1.5, .96, .64, .12, .026, dict(finish='black')),
        ]),
        dict(id='w5', frames=[
            ('hang', -.36, 1.71, .36, .24, .06, .02, dict(finish='white')),
            ('hang', .36, 1.71, .36, .24, .06, .02, dict(finish='white')),
            ('hang', -.36, 1.29, .36, .24, .06, .02, dict(finish='white')),
            ('hang', .36, 1.29, .36, .24, .06, .02, dict(finish='white')),
        ]),
        dict(id='w6', title=(0, 1.5, 2.2, .7), frames=[]),
    ],
)

GALLERY = dict(
    camera=dict(width=4.6, dist=6.8, z=1.45, shift=-.085),
    wall=(.84, .835, .82), light='track', floor='concrete', spot=(1, .9, .78), ambient=1.0, ink='#2b2a28', lettering='caps',
    sections=[
        dict(id='g1', frames=[
            ('hang', -1.05, 1.5, .72, .48, .12, .03, dict(finish='white', label=True)),
            ('hang', 1.0, 1.5, .42, .56, .10, .016, dict(finish='black', label=True)),
        ]),
        dict(id='g2', frames=[
            ('hang', -.12, 1.52, 1.0, .667, .14, .03, dict(finish='white', label=True)),
        ]),
        dict(id='g3', frames=[
            ('hang', -1.4, 1.5, .34, .453, .09, .016, dict(finish='black', label=True)),
            ('hang', 0, 1.5, .34, .453, .09, .016, dict(finish='black', label=True)),
            ('hang', 1.4, 1.5, .34, .453, .09, .016, dict(finish='black', label=True)),
        ]),
        dict(id='g4', frames=[
            ('hang', -.75, 1.83, .48, .32, .08, .022, dict(finish='white')),
            ('hang', -.75, 1.17, .48, .32, .08, .022, dict(finish='white', label=True)),
            ('hang', .95, 1.5, .40, .533, .09, .022, dict(finish='white', label=True)),
        ]),
        dict(id='g5', title=(0, 1.5, 2.6, .8), frames=[]),
    ],
)

MUSEUM = dict(
    camera=dict(width=4.6, dist=6.8, z=1.5, shift=-.075),
    wall=(.21, .06, .05), light='track', floor='planks', spot=(1, .82, .62), ambient=.45, dado=True, ink='#d8c08a', lettering='serif',
    sections=[
        dict(id='m1', frames=[
            ('hang', -1.05, 1.62, .60, .40, .10, .075, dict(finish='gilt', label=True)),
            ('hang', 1.05, 1.62, .40, .533, .09, .075, dict(finish='gilt', label=True)),
        ]),
        dict(id='m2', frames=[
            ('hang', -.12, 1.64, .86, .573, .11, .085, dict(finish='gilt', label=True)),
        ]),
        dict(id='m3', frames=[
            ('hang', -1.42, 1.62, .30, .40, .07, .07, dict(finish='gilt', label=True)),
            ('hang', 0, 1.62, .30, .40, .07, .07, dict(finish='gilt', label=True)),
            ('hang', 1.42, 1.62, .30, .40, .07, .07, dict(finish='gilt', label=True)),
        ]),
        dict(id='m4', title=(0, 1.62, 2.6, .8), frames=[]),
    ],
)

ROOMS = dict(home=HOME, wall=PLAIN, gallery=GALLERY, museum=MUSEUM)
