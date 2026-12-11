"""The photo wall's rooms, and the sections of wall each is made of.

Sizes are in metres. x runs along the wall from the section's centre, z up from the floor. A section
is exactly one camera width of wall; sections are rendered one by one and joined in any order, so
only plain wall may reach their edges and the room's light repeats every section width.

A frame: (kind, cx, cz, window w, window h, mat margin, moulding, extra)
  kind   'hang' on the wall, or 'lean' on the furniture top (cz is then ignored)
  window the photo's visible size; its shape decides which photos go there
  extra  dict: finish (frame material), depth, label (True: a label card to its right), base (for
         a frame leaning in a shelf: the height it stands at)

A section's hang says how its frames are arranged, so a show can keep to one way: 'line' (hung
in one level row), 'salon' (staggered, grouped, leaning), or neither (one frame, or a title):
fits both. decor: things on the furniture, at the heights given (see scene.py).

A room may be another's variant: the same sections with another wall colour or light, rendered
on their own (their light bounces differently), under their own name.
"""

HOME = dict(
    camera=dict(width=3.4, dist=6.2, z=1.36, shift=0.0),
    wall=(.80, .795, .775), light='window', floor='none', ink='#34302b', lettering='serif',
    sections=[
        dict(id='h1', hang='salon', furniture=[('sideboard', -1.25, 1.25, .78, 'walnut', 4)], frames=[
            ('hang', -.18, 1.38, .62, .413, .10, .024, dict(finish='black')),
            ('hang', .78, 1.56, .24, .32, .065, .022, dict(finish='oak')),
            ('lean', -.95, 0, .15, .20, .04, .016, dict(finish='black')),
            ('lean', .88, 0, .17, .113, .035, .018, dict(finish='white')),
        ]),
        dict(id='h2', hang='salon', furniture=[('console', -1.45, -.05, .80, 'oak')], frames=[
            ('hang', -.97, 1.33, .24, .16, .05, .018, dict(finish='black')),
            ('hang', -.45, 1.33, .24, .16, .05, .018, dict(finish='black')),
            ('hang', -.97, 1.66, .24, .16, .05, .018, dict(finish='black')),
            ('hang', -.45, 1.66, .24, .16, .05, .018, dict(finish='black')),
            ('hang', .86, 1.45, .40, .533, .08, .026, dict(finish='walnut')),
            ('lean', -1.2, 0, .13, .18, .035, .016, dict(finish='oak')),
        ]),
        dict(id='h3', hang='salon', furniture=[('cabinet', -1.05, 1.05, .62, 'white')], frames=[
            ('hang', .08, 1.30, .78, .52, .10, .028, dict(finish='oak')),
            ('hang', -1.08, 1.55, .17, .227, .045, .018, dict(finish='white')),
            ('lean', .78, 0, .19, .127, .035, .018, dict(finish='black')),
        ]),
        dict(id='h4', hang='salon', furniture=[('ledge', -1.3, 1.3, 1.02, 'paleoak')], frames=[
            ('lean', -.95, 0, .30, .20, .05, .02, dict(finish='black')),
            ('lean', -.40, 0, .20, .267, .045, .02, dict(finish='oak')),
            ('lean', .18, 0, .27, .18, .045, .02, dict(finish='walnut')),
            ('lean', .80, 0, .17, .227, .04, .018, dict(finish='white')),
            ('hang', -.55, 1.78, .34, .227, .06, .02, dict(finish='black')),
            ('hang', .45, 1.80, .30, .20, .06, .02, dict(finish='oak')),
        ]),
        dict(id='h5', hang='salon', furniture=[('sideboard', -1.1, 1.1, .76, 'black', 3)], frames=[
            ('lean', -.48, 0, .40, .533, .08, .026, dict(finish='oak')),
            ('hang', .52, 1.56, .42, .28, .07, .022, dict(finish='black')),
            ('lean', .72, 0, .16, .107, .03, .016, dict(finish='white')),
        ]),
        dict(id='h6', title=(0, 1.5, 2.0, .6), furniture=[('sideboard', -.95, .95, .78, 'walnut', 3)], frames=[]),
        dict(id='h7', hang='line', furniture=[('sideboard', -1.3, 1.3, .78, 'walnut', 4)],
             decor=[('vase', -1.02, .78, .30, .065, 'white'), ('books', .98, .78, 3, 'flat')], frames=[
            ('hang', -.78, 1.50, .40, .267, .07, .02, dict(finish='black')),
            ('hang', 0, 1.50, .40, .267, .07, .02, dict(finish='black')),
            ('hang', .78, 1.50, .40, .267, .07, .02, dict(finish='black')),
        ]),
        dict(id='h8', hang='line', furniture=[('console', -1.1, 1.1, .80, 'oak')],
             decor=[('bowl', .86, .80, .11, 'grey', -.2)], frames=[
            ('hang', -.48, 1.52, .36, .48, .08, .024, dict(finish='walnut')),
            ('hang', .48, 1.52, .36, .48, .08, .024, dict(finish='walnut')),
        ]),
        dict(id='h9', furniture=[('sideboard', -1.2, 1.2, .62, 'oak', 3)],
             decor=[('vase', .92, .62, .38, .07, 'grey'), ('bowl', -.9, .62, .09, 'white')], frames=[
            ('hang', 0, 1.38, .84, .56, .11, .028, dict(finish='oak')),
        ]),
    ],
)

PLAIN = dict(
    camera=dict(width=3.6, dist=6.4, z=1.5, shift=0.0),
    wall=(.81, .805, .79), light='window', floor='none', ink='#34302b', lettering='serif',
    sections=[
        dict(id='w1', hang='line', frames=[
            ('hang', -1.15, 1.5, .48, .32, .08, .022, dict(finish='black')),
            ('hang', 0, 1.52, .34, .453, .08, .022, dict(finish='oak')),
            ('hang', 1.15, 1.5, .48, .32, .08, .022, dict(finish='white')),
        ]),
        dict(id='w2', hang='line', frames=[
            ('hang', -.6, 1.5, .44, .587, .09, .026, dict(finish='walnut')),
            ('hang', .6, 1.5, .44, .587, .09, .026, dict(finish='black')),
        ]),
        dict(id='w3', hang='salon', frames=[
            ('hang', -.12, 1.5, .62, .413, .09, .024, dict(finish='black')),
            ('hang', .82, 1.68, .22, .293, .05, .018, dict(finish='oak')),
            ('hang', .82, 1.25, .22, .147, .045, .018, dict(finish='white')),
            ('hang', -1.02, 1.66, .26, .173, .05, .018, dict(finish='white')),
            ('hang', -1.02, 1.30, .20, .267, .05, .018, dict(finish='black')),
        ]),
        dict(id='w4', frames=[
            ('hang', 0, 1.5, .96, .64, .12, .026, dict(finish='black')),
        ]),
        dict(id='w5', hang='salon', frames=[
            ('hang', -.36, 1.71, .36, .24, .06, .02, dict(finish='white')),
            ('hang', .36, 1.71, .36, .24, .06, .02, dict(finish='white')),
            ('hang', -.36, 1.29, .36, .24, .06, .02, dict(finish='white')),
            ('hang', .36, 1.29, .36, .24, .06, .02, dict(finish='white')),
        ]),
        dict(id='w6', title=(0, 1.5, 2.2, .7), frames=[]),
        dict(id='w7', hang='salon', frames=[
            ('hang', -.11, 1.45, .56, .373, .09, .024, dict(finish='black')),
            ('hang', .79, 1.62, .22, .293, .05, .018, dict(finish='white')),
            ('hang', .79, 1.20, .26, .173, .045, .018, dict(finish='oak')),
            ('hang', -.81, 1.68, .20, .20, .05, .018, dict(finish='walnut')),
            ('hang', -.81, 1.26, .18, .24, .045, .018, dict(finish='black')),
        ]),
        dict(id='w8', hang='line', frames=[
            ('hang', -1.11, 1.5, .30, .20, .06, .02, dict(finish='oak')),
            ('hang', -.37, 1.5, .30, .20, .06, .02, dict(finish='oak')),
            ('hang', .37, 1.5, .30, .20, .06, .02, dict(finish='oak')),
            ('hang', 1.11, 1.5, .30, .20, .06, .02, dict(finish='oak')),
        ]),
    ],
)

GALLERY = dict(
    camera=dict(width=4.6, dist=6.8, z=1.45, shift=-.085),
    wall=(.84, .835, .82), light='track', floor='concrete', trim='shadowgap', spot=(1, .9, .78), ambient=1.0, ink='#2b2a28', lettering='caps',
    sections=[
        dict(id='g1', hang='line', frames=[
            ('hang', -1.05, 1.5, .72, .48, .12, .03, dict(finish='white', label=True)),
            ('hang', 1.0, 1.5, .42, .56, .10, .016, dict(finish='black', label=True)),
        ]),
        dict(id='g2', frames=[
            ('hang', -.12, 1.52, 1.0, .667, .14, .03, dict(finish='white', label=True)),
        ]),
        dict(id='g3', hang='line', frames=[
            ('hang', -1.4, 1.5, .34, .453, .09, .016, dict(finish='black', label=True)),
            ('hang', 0, 1.5, .34, .453, .09, .016, dict(finish='black', label=True)),
            ('hang', 1.4, 1.5, .34, .453, .09, .016, dict(finish='black', label=True)),
        ]),
        dict(id='g4', hang='salon', frames=[
            ('hang', -.75, 1.83, .48, .32, .08, .022, dict(finish='white')),
            ('hang', -.75, 1.17, .48, .32, .08, .022, dict(finish='white', label=True)),
            ('hang', .95, 1.5, .40, .533, .09, .022, dict(finish='white', label=True)),
        ]),
        dict(id='g5', title=(0, 1.5, 2.6, .8), frames=[]),
        dict(id='g6', hang='salon', frames=[
            ('hang', -.65, 1.55, .60, .80, .12, .03, dict(finish='white', label=True)),
            ('hang', .75, 1.83, .40, .267, .08, .02, dict(finish='black')),
            ('hang', .75, 1.20, .40, .267, .08, .02, dict(finish='black', label=True)),
        ]),
        dict(id='g7', hang='salon', frames=[
            ('hang', -1.3, 1.62, .34, .453, .09, .016, dict(finish='black', label=True)),
            ('hang', -.1, 1.40, .66, .44, .12, .03, dict(finish='white', label=True)),
            ('hang', 1.25, 1.70, .26, .26, .08, .016, dict(finish='white')),
            ('hang', 1.25, 1.18, .26, .173, .08, .016, dict(finish='black', label=True)),
        ]),
    ],
)

MUSEUM = dict(
    camera=dict(width=4.6, dist=6.8, z=1.5, shift=-.075),
    wall=(.21, .06, .05), light='track', floor='planks', spot=(1, .82, .62), ambient=.45, trim='dado', ink='#d8c08a', lettering='serif',
    sections=[
        dict(id='m1', hang='line', frames=[
            ('hang', -1.05, 1.62, .60, .40, .10, .075, dict(finish='gilt', label=True)),
            ('hang', 1.05, 1.62, .40, .533, .09, .075, dict(finish='gilt', label=True)),
        ]),
        dict(id='m2', frames=[
            ('hang', -.12, 1.64, .86, .573, .11, .085, dict(finish='gilt', label=True)),
        ]),
        dict(id='m3', hang='line', frames=[
            ('hang', -1.42, 1.62, .30, .40, .07, .07, dict(finish='gilt', label=True)),
            ('hang', 0, 1.62, .30, .40, .07, .07, dict(finish='gilt', label=True)),
            ('hang', 1.42, 1.62, .30, .40, .07, .07, dict(finish='gilt', label=True)),
        ]),
        dict(id='m4', title=(0, 1.62, 2.6, .8), frames=[]),
        dict(id='m5', hang='salon', frames=[
            ('hang', 0, 1.55, .80, .533, .10, .085, dict(finish='gilt', label=True)),
            ('hang', -1.2, 1.92, .26, .347, .06, .065, dict(finish='gilt')),
            ('hang', -1.2, 1.25, .26, .347, .06, .065, dict(finish='gilt', label=True)),
            ('hang', 1.2, 1.92, .26, .347, .06, .065, dict(finish='gilt')),
            ('hang', 1.2, 1.25, .26, .347, .06, .065, dict(finish='gilt', label=True)),
        ]),
        dict(id='m6', hang='salon', frames=[
            ('hang', -1.08, 1.6, .50, .667, .10, .08, dict(finish='gilt', label=True)),
            ('hang', .37, 1.95, .44, .293, .06, .07, dict(finish='gilt')),
            ('hang', .37, 1.32, .44, .293, .06, .07, dict(finish='gilt', label=True)),
            ('hang', 1.27, 1.62, .22, .293, .05, .06, dict(finish='gilt')),
        ]),
    ],
)

# 日系: a Japanese home in the way of a well-known plain-goods shop: stacking shelves of light oak
# with 40 cm open boxes, oak drawers with a finger hole, books, files and storage boxes, stoneware
# (no plants: rendered ones look artificial); thin oak frames with wide mats, some standing in the shelves. A stack is (x0, x1,
# rows, finish, what each box holds from the bottom left, row by row).
JAPAN = dict(
    camera=dict(width=3.4, dist=6.2, z=1.12, shift=0.0),
    wall=(.835, .815, .78), light='window', floor='none', ink='#3a342c', lettering='serif',
    sections=[
        dict(id='j1', hang='line',
             furniture=[('stack', -1.01, 1.01, 2, 'lightoak', ['files', 'drawers2', 'pp', 'drawers2', 'basket',
                                                                'books', 'bowl', 'drawers2', 'mags', 'vase'])],
             decor=[('jar', -.78, .82, .14, .07, 'clay', -.15), ('books', .55, .82, 3, 'flat', -.15), ('vase', .86, .82, .24, .05, 'grey', -.15)], frames=[
            ('hang', -.72, 1.42, .28, .373, .08, .016, dict(finish='lightoak')),
            ('hang', 0, 1.42, .28, .373, .08, .016, dict(finish='lightoak')),
            ('hang', .72, 1.42, .28, .373, .08, .016, dict(finish='lightoak')),
        ]),
        dict(id='j2', hang='salon',
             furniture=[('stack', -1.10, -.28, 3, 'lightoak', ['files', 'pp', 'drawers2', 'books', 'mags', '']),
                        ('stack', -.26, .96, 2, 'lightoak', ['greybox', 'drawers2', 'books', 'drawers2', 'bowl', 'mags'])],
             decor=[('jar', -.7, 1.22, .2, .08, 'clay', -.15), ('vase', -.05, .82, .22, .05, 'white', -.15)], frames=[
            ('hang', .38, 1.34, .44, .293, .08, .016, dict(finish='lightoak')),
            ('hang', .92, 1.53, .20, .267, .05, .016, dict(finish='white')),
            ('hang', .92, 1.10, .18, .18, .045, .016, dict(finish='black')),
            ('hang', -.7, 1.75, .26, .173, .05, .016, dict(finish='lightoak')),
            ('lean', -.49, 0, .16, .213, .04, .016, dict(finish='lightoak', base=.82)),
        ]),
        dict(id='j3', hang='line',
             furniture=[('stack', -.81, .81, 1, 'lightoak', ['pp', 'books', 'drawers2', 'basket'])],
             decor=[('books', -.55, .42, 3, 'flat', -.15), ('bowl', -.55, None, .08, 'white', -.15), ('vase', .58, .42, .26, .055, 'white', -.15)], frames=[
            ('hang', -.45, 1.32, .36, .48, .09, .018, dict(finish='white')),
            ('hang', .45, 1.32, .36, .48, .09, .018, dict(finish='white')),
        ]),
        dict(id='j4', hang='salon',
             furniture=[('stack', -1.21, 1.21, 1, 'lightoak', ['drawers2', 'books', 'greybox', 'basket', 'mags', 'drawers2']),
                        ('ledge', -1.25, 1.25, 1.0, 'lightoak')],
             frames=[
            ('lean', -.85, 0, .30, .20, .05, .016, dict(finish='lightoak')),
            ('lean', -.3, 0, .20, .267, .045, .016, dict(finish='white')),
            ('lean', .3, 0, .27, .18, .045, .016, dict(finish='black')),
            ('lean', .85, 0, .17, .227, .04, .016, dict(finish='lightoak')),
            ('hang', -.55, 1.68, .34, .227, .06, .018, dict(finish='lightoak')),
            ('hang', .5, 1.76, .26, .347, .06, .018, dict(finish='white')),
        ]),
        dict(id='j5',
             furniture=[('stack', -.81, .81, 2, 'lightoak', ['files', 'drawers2', 'pp', 'books', 'bowl', 'drawers2', 'mags', 'vase'])],
             decor=[('books', -.6, .82, 3, 'flat', -.15), ('bowl', -.6, None, .07, 'clay', -.15), ('jar', .58, .82, .18, .075, 'grey', -.15)], frames=[
            ('hang', 0, 1.42, .70, .467, .11, .02, dict(finish='lightoak')),
        ]),
        dict(id='j6', title=(0, 1.48, 2.0, .6),
             furniture=[('stack', -.61, .61, 2, 'lightoak', ['drawers2', 'books', 'pp', 'mags', 'bowl', 'drawers2'])],
             decor=[('jar', -.42, .82, .16, .07, 'clay', -.15), ('books', .4, .82, 2, 'flat', -.15)], frames=[]),
    ],
)


def variant(base, **change):
    return dict(base, **change)


ROOMS = dict(
    home=HOME, japan=JAPAN, wall=PLAIN, gallery=GALLERY, museum=MUSEUM,
    # 美術館・暖白: a white with a little warmth in it
    **{'gallery-warm': variant(GALLERY, wall=(.86, .795, .64))},
    # 博物館: the classic gallery colours besides the red
    **{'museum-blue': variant(MUSEUM, wall=(.03, .058, .15))},
    **{'museum-green': variant(MUSEUM, wall=(.04, .1, .065))},
    **{'museum-grey': variant(MUSEUM, wall=(.07, .075, .085))},
)
